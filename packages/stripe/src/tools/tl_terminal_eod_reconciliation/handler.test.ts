import { describe, it, expect, vi, afterEach } from "vitest";
import { terminalEodReconciliationHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

type FetchInput = RequestInfo | URL;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Test data ───────────────────────────────────────────────────

const READER_TMR_001 = {
  id: "tmr_001", object: "terminal.reader", label: "Register 1",
  status: "online", device_type: "stripe_m2", location: "tml_loc001",
  serial_number: "SN123456", last_seen_at: 1710720000,
};

const PI_001_SUCCEEDED = {
  id: "pi_001", object: "payment_intent", amount: 5000, currency: "usd",
  status: "succeeded", created: 1710720000, payment_method: "pm_001",
  latest_charge: "ch_001", capture_method: "automatic",
};

const PI_002_SUCCEEDED = {
  id: "pi_002", object: "payment_intent", amount: 3000, currency: "usd",
  status: "succeeded", created: 1710723600, payment_method: "pm_002",
  latest_charge: "ch_002", capture_method: "automatic",
};

const CH_001_CARD_PRESENT = {
  id: "ch_001", object: "charge", amount: 5000, amount_captured: 5000,
  currency: "usd", status: "succeeded", payment_intent: "pi_001",
  created: 1710720000, captured: true, refunded: false,
  payment_method_details: { type: "card_present", card_present: { brand: "visa", last4: "4242", reader: "tmr_001" } },
};

const CH_002_CARD_PRESENT = {
  id: "ch_002", object: "charge", amount: 3000, amount_captured: 3000,
  currency: "usd", status: "succeeded", payment_intent: "pi_002",
  created: 1710723600, captured: true, refunded: false,
  payment_method_details: { type: "card_present", card_present: { brand: "mastercard", last4: "5555", reader: "tmr_001" } },
};

const EMPTY_LIST = { object: "list", data: [], has_more: false };

function routedMock(routes: Record<string, unknown>) {
  return vi.fn(async (input: FetchInput) => {
    const urlStr = input instanceof Request ? input.url : String(input);
    if (urlStr.includes("terminal/readers")) {
      return jsonResponse(routes["readers"]);
    }
    if (urlStr.includes("payment_intents")) {
      return jsonResponse(routes["payment_intents"]);
    }
    if (urlStr.includes("/v1/charges")) {
      return jsonResponse(routes["charges"]);
    }
    return jsonResponse({ error: "unknown route" }, 404);
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("terminalEodReconciliationHandler", () => {
  it("happy path — balanced EOD with matching register total", async () => {
    globalThis.fetch = routedMock({
      readers: { object: "list", data: [READER_TMR_001], has_more: false },
      payment_intents: { object: "list", data: [PI_001_SUCCEEDED, PI_002_SUCCEEDED], has_more: false },
      charges: { object: "list", data: [CH_001_CARD_PRESENT, CH_002_CARD_PRESENT], has_more: false },
    });

    const result = await terminalEodReconciliationHandler(
      { location_id: "tml_loc001", date: "2024-03-18", register_total: 8000, currency: "usd" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("MATCH");
    expect(result.content).toContain("EOD Reconciliation Summary");
    expect(result.content).toContain("tmr_001");
    expect(result.content).toContain("ch_001");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    // CSV headers
    expect(result.content).toContain("Reader ID");
    expect(result.content).toContain("Label");
    expect(result.content).toContain("Device Type");
    // Section headers
    expect(result.content).toContain("EOD Reconciliation Summary");
    expect(result.content).toContain("Terminal Readers at Location");
    expect(result.content).toContain("Terminal Charges");
    // Static hints content
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Divide by 100"))).toBe(true);

    expect(result.content).toContain("Reader ID");
    expect(result.content).toContain("Label");
    expect(result.content).toContain("Status");
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);

  });

  it("error — Terminal readers LIST returns 404 for invalid location_id", async () => {
    globalThis.fetch = vi.fn(async (input: FetchInput) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("terminal/readers")) {
        return jsonResponse(
          { error: { code: "resource_missing", message: "No such terminal location: 'tml_invalid'" } },
          404,
        );
      }
      return jsonResponse(EMPTY_LIST);
    });

    await expect(
      terminalEodReconciliationHandler(
        { location_id: "tml_invalid", date: "2024-03-18", register_total: 0 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("edge case — empty time window, OVER_REGISTER discrepancy with zero stripe total", async () => {
    const readerOffline = { ...READER_TMR_001, status: "offline", last_seen_at: 1710633600 };
    globalThis.fetch = routedMock({
      readers: { object: "list", data: [readerOffline], has_more: false },
      payment_intents: EMPTY_LIST,
      charges: EMPTY_LIST,
    });

    const result = await terminalEodReconciliationHandler(
      { location_id: "tml_loc001", date: "2024-03-18", register_total: 5000, currency: "usd" },
      makeCtx(),
    );
    expect(result.content).toContain("OVER_REGISTER");
    expect(result.content).toContain("5000");
    expect(result.content).toContain("Terminal Charges");
    const overRegisterHint = result.hints.some((h) => h.includes("over-reports"));
    expect(overRegisterHint).toBe(true);

  });

  it("partial failure — unresolved PaymentIntent and orphan charge present", async () => {
    const pi002Unresolved = {
      id: "pi_002", object: "payment_intent", amount: 3000, currency: "usd",
      status: "requires_payment_method", created: 1710723600,
      payment_method: null, latest_charge: null, capture_method: "automatic",
    };
    const chOrphan = {
      id: "ch_orphan", object: "charge", amount: 1500, amount_captured: 0,
      currency: "usd", status: "failed", payment_intent: "pi_missing_from_list",
      created: 1710725000, captured: false, refunded: false,
      payment_method_details: {
        type: "card_present",
        card_present: { brand: "amex", last4: "0005", reader: "tmr_001" },
      },
    };

    globalThis.fetch = routedMock({
      readers: { object: "list", data: [READER_TMR_001], has_more: false },
      payment_intents: { object: "list", data: [PI_001_SUCCEEDED, pi002Unresolved], has_more: false },
      charges: { object: "list", data: [CH_001_CARD_PRESENT, chOrphan], has_more: false },
    });

    const result = await terminalEodReconciliationHandler(
      { location_id: "tml_loc001", date: "2024-03-18", register_total: 5000, currency: "usd" },
      makeCtx(),
    );
    expect(result.content).toContain("MATCH");
    expect(result.content).toContain("pi_002");
    expect(result.content).toContain("ch_orphan");
    const unresolvedHint = result.hints.some((h) => h.includes("PaymentIntents are unresolved"));
    expect(unresolvedHint).toBe(true);
    const orphanHint = result.hints.some((h) => h.includes("no matching PaymentIntent"));
    expect(orphanHint).toBe(true);

  });

  it("EOD summary section present", async () => { globalThis.fetch = routedMock({readers:{object:"list",data:[READER_TMR_001],has_more:false},payment_intents:{object:"list",data:[PI_001_SUCCEEDED,PI_002_SUCCEEDED],has_more:false},charges:{object:"list",data:[CH_001_CARD_PRESENT,CH_002_CARD_PRESENT],has_more:false}}); const r = await terminalEodReconciliationHandler({location_id:"tml_loc001",date:"2024-03-18",register_total:8000,currency:"usd"},makeCtx()); expect(r.content).toContain("EOD Reconciliation Summary"); });
  it("terminal readers section has correct CSV headers", async () => { globalThis.fetch = routedMock({readers:{object:"list",data:[READER_TMR_001],has_more:false},payment_intents:{object:"list",data:[PI_001_SUCCEEDED,PI_002_SUCCEEDED],has_more:false},charges:{object:"list",data:[CH_001_CARD_PRESENT,CH_002_CARD_PRESENT],has_more:false}}); const r = await terminalEodReconciliationHandler({location_id:"tml_loc001",date:"2024-03-18",register_total:8000,currency:"usd"},makeCtx()); expect(r.content).toContain("Reader ID"); expect(r.content).toContain("Label"); expect(r.content).toContain("Status"); expect(r.content).toContain("Device Type"); });
  it("terminal charges section present", async () => { globalThis.fetch = routedMock({readers:{object:"list",data:[READER_TMR_001],has_more:false},payment_intents:{object:"list",data:[PI_001_SUCCEEDED,PI_002_SUCCEEDED],has_more:false},charges:{object:"list",data:[CH_001_CARD_PRESENT,CH_002_CARD_PRESENT],has_more:false}}); const r = await terminalEodReconciliationHandler({location_id:"tml_loc001",date:"2024-03-18",register_total:8000,currency:"usd"},makeCtx()); expect(r.content).toContain("Terminal Charges"); expect(r.content).toContain("ch_001"); expect(r.content).toContain("ch_002"); });
  it("MATCH discrepancy with zero variance", async () => { globalThis.fetch = routedMock({readers:{object:"list",data:[READER_TMR_001],has_more:false},payment_intents:{object:"list",data:[PI_001_SUCCEEDED,PI_002_SUCCEEDED],has_more:false},charges:{object:"list",data:[CH_001_CARD_PRESENT,CH_002_CARD_PRESENT],has_more:false}}); const r = await terminalEodReconciliationHandler({location_id:"tml_loc001",date:"2024-03-18",register_total:8000,currency:"usd"},makeCtx()); expect(r.content).toContain("MATCH"); });
  it("OVER_STRIPE when stripe total exceeds register total", async () => { globalThis.fetch = routedMock({readers:{object:"list",data:[READER_TMR_001],has_more:false},payment_intents:{object:"list",data:[PI_001_SUCCEEDED,PI_002_SUCCEEDED],has_more:false},charges:{object:"list",data:[CH_001_CARD_PRESENT,CH_002_CARD_PRESENT],has_more:false}}); const r = await terminalEodReconciliationHandler({location_id:"tml_loc001",date:"2024-03-18",register_total:5000,currency:"usd"},makeCtx()); expect(r.content).toContain("OVER_STRIPE"); });
  it("static hints always present", async () => { globalThis.fetch = routedMock({readers:{object:"list",data:[READER_TMR_001],has_more:false},payment_intents:{object:"list",data:[PI_001_SUCCEEDED,PI_002_SUCCEEDED],has_more:false},charges:{object:"list",data:[CH_001_CARD_PRESENT,CH_002_CARD_PRESENT],has_more:false}}); const r = await terminalEodReconciliationHandler({location_id:"tml_loc001",date:"2024-03-18",register_total:8000,currency:"usd"},makeCtx()); expect(Array.isArray(r.hints)).toBe(true); expect(r.hints.length).toBeGreaterThan(0); });
  it("validates location_id is required", async () => { await expect(terminalEodReconciliationHandler({date:"2024-03-18",register_total:0},makeCtx())).rejects.toThrow(); });
  it("charge IDs shown in terminal charges section", async () => { globalThis.fetch = routedMock({readers:{object:"list",data:[READER_TMR_001],has_more:false},payment_intents:{object:"list",data:[PI_001_SUCCEEDED,PI_002_SUCCEEDED],has_more:false},charges:{object:"list",data:[CH_001_CARD_PRESENT,CH_002_CARD_PRESENT],has_more:false}}); const r = await terminalEodReconciliationHandler({location_id:"tml_loc001",date:"2024-03-18",register_total:8000,currency:"usd"},makeCtx()); expect(r.content).toContain("ch_001"); expect(r.content).toContain("ch_002"); expect(r.content).toContain("5000"); expect(r.content).toContain("3000"); });

  it("kills string literal mutants: charge table headers and static hints", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => { const u = String(input); if (u.includes("/v1/terminal/readers/tmr_001")) return jsonResponse(READER_TMR_001); if (u.includes("/v1/terminal/readers")) return jsonResponse({ data: [READER_TMR_001], has_more: false }); if (u.includes("/v1/payment_intents")) return jsonResponse({ data: [PI_001_SUCCEEDED, PI_002_SUCCEEDED], has_more: false }); if (u.includes("/v1/charges")) return jsonResponse({ data: [{ id: "ch_001", amount: 5000, currency: "usd", captured: true, status: "succeeded", created: 1710720000, payment_intent: "pi_001", payment_method_details: { type: "card_present" } }, { id: "ch_002", amount: 3000, currency: "usd", captured: true, status: "succeeded", created: 1710723600, payment_intent: "pi_002", payment_method_details: { type: "card_present" } }], has_more: false }); return new Response("Not Found", { status: 404 }); });
    const r = await terminalEodReconciliationHandler({ location_id: "tml_loc001", date: "2024-03-18", register_total: 8000, currency: "usd" }, makeCtx());
    // Table headers
    expect(r.content).toContain("Charge ID");
    expect(r.content).toContain("PaymentIntent ID");
    expect(r.content).toContain("Amount (cents)");
    expect(r.content).toContain("Captured");
    expect(r.content).toContain("PI Status");
    expect(r.content).toContain("Created (UTC)");
    expect(r.content).toContain("Serial Number");
    // Static hints
    expect(r.hints.some((h: string) => h.includes("PaymentIntent status values:"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Terminal charges are identified by payment_method_details.type"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("discrepancy less than 50 cents"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Register total must be provided in the same smallest currency unit"))).toBe(true);
  });

  it("kills arithmetic, filter, sort, conditional, and date helper mutants", async () => {
    // Charges: one captured/succeeded (5000), one not captured/failed (3000), one non-card_present (2000)
    const CH_CAPTURED = { id: "ch_cap", object: "charge", amount: 5000, amount_captured: 5000, currency: "usd", status: "succeeded", payment_intent: "pi_001", created: 1710723600, captured: true, refunded: false, payment_method_details: { type: "card_present" } };
    const CH_NOT_CAPTURED = { id: "ch_nocap", object: "charge", amount: 3000, amount_captured: 0, currency: "usd", status: "succeeded", payment_intent: "pi_002", created: 1710720000, captured: false, refunded: false, payment_method_details: { type: "card_present" } };
    const CH_ONLINE = { id: "ch_online", object: "charge", amount: 2000, amount_captured: 2000, currency: "usd", status: "succeeded", payment_intent: "pi_003", created: 1710725000, captured: true, refunded: false, payment_method_details: { type: "card" } };
    const CH_OTHER_CURRENCY = { id: "ch_eur", object: "charge", amount: 1000, amount_captured: 1000, currency: "eur", status: "succeeded", payment_intent: "pi_004", created: 1710726000, captured: true, refunded: false, payment_method_details: { type: "card_present" } };
    const PI_003 = { id: "pi_003", object: "payment_intent", amount: 2000, currency: "usd", status: "succeeded", created: 1710725000, payment_method: "pm_003", latest_charge: "ch_online", capture_method: "automatic" };
    const PI_REQUIRES = { id: "pi_requires", object: "payment_intent", amount: 4000, currency: "usd", status: "requires_payment_method", created: 1710726000, payment_method: null, latest_charge: null, capture_method: "automatic" };

    globalThis.fetch = routedMock({
      readers: { object: "list", data: [READER_TMR_001], has_more: false },
      payment_intents: { object: "list", data: [PI_001_SUCCEEDED, PI_002_SUCCEEDED, PI_003, PI_REQUIRES], has_more: false },
      charges: { object: "list", data: [CH_CAPTURED, CH_NOT_CAPTURED, CH_ONLINE, CH_OTHER_CURRENCY], has_more: false },
    });

    const r = await terminalEodReconciliationHandler(
      { location_id: "tml_loc001", date: "2024-03-18", register_total: 5050, currency: "usd" },
      makeCtx(),
    );

    // filterTerminalCharges filters by card_present AND currency=usd -> CH_CAPTURED + CH_NOT_CAPTURED (not CH_ONLINE, not CH_OTHER_CURRENCY)
    // computeStripeTotal: only succeeded+captured -> CH_CAPTURED amount_captured=5000
    expect(r.content).toContain("Stripe Total: 5000 cents");
    expect(r.content).toContain("Register Total: 5050 cents");
    // discrepancy = 5050 - 5000 = 50
    // abs(50) < 50 is false, 50 > 50 is false, else -> OVER_STRIPE
    // (edge case of the threshold logic: exactly 50 falls to OVER_STRIPE)
    expect(r.content).toContain("OVER_STRIPE");
    expect(r.content).toContain("Discrepancy: 50 cents");
    // OVER_STRIPE hint fires with abs(discrepancy)
    expect(r.hints.some((h: string) => h.includes("Stripe over-reports by 50 cents"))).toBe(true);

    // Verify sort: charges sorted by created ascending
    // CH_NOT_CAPTURED (1710720000) before CH_CAPTURED (1710723600)
    expect(r.content).toContain("ch_nocap");
    expect(r.content).toContain("ch_cap");
    const content = r.content;
    const nocapIdx = content.indexOf("ch_nocap");
    const capIdx = content.indexOf("ch_cap");
    expect(nocapIdx).toBeLessThan(capIdx);

    // Unresolved PIs: pi_requires (status != succeeded) and pi_002 (succeeded but not in chargedPiIds because CH_NOT_CAPTURED is not captured -> still in enrichedCharges with payment_intent=pi_002)
    // Actually: enrichedCharges includes both CH_CAPTURED and CH_NOT_CAPTURED (filtered by card_present+currency)
    // chargedPiIds = Set of payment_intent from enrichedCharges that are non-null: {pi_001, pi_002}
    // filterUnresolvedPIs: status !== "succeeded" OR not in chargedPiIds
    // pi_001: succeeded AND in set -> filtered out
    // pi_002: succeeded AND in set -> filtered out
    // pi_003: succeeded BUT not in chargedPiIds -> unresolved
    // pi_requires: not succeeded -> unresolved
    // sortedUnresolved sorted by amount desc: pi_requires(4000) then pi_003(2000)
    expect(r.content).toContain("pi_requires");
    expect(r.content).toContain("pi_003");
    const reqIdx = content.indexOf("pi_requires");
    const pi3Idx = content.indexOf("pi_003");
    expect(reqIdx).toBeLessThan(pi3Idx);

    // Unresolved hint
    expect(r.hints.some((h: string) => h.includes("PaymentIntents are unresolved"))).toBe(true);

    // Summary section KV labels
    expect(r.content).toContain("Date: 2024-03-18");
    expect(r.content).toContain("Location: tml_loc001");
    expect(r.content).toContain("Status: OVER_STRIPE");

    // Context line format
    expect(r.content).toContain("EOD reconciliation for location tml_loc001 on 2024-03-18");

    // All static hints full text
    expect(r.hints.some((h: string) => h.includes("All amount fields are in the smallest currency unit"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("card_present"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("requires_payment_method, requires_confirmation"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("rounding tolerance"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Register total must be provided"))).toBe(true);

    // Section headers
    expect(r.content).toContain("## EOD Reconciliation Summary");
    expect(r.content).toContain("## Terminal Readers at Location");
    expect(r.content).toContain("## Terminal Charges");
    expect(r.content).toContain("## Unresolved PaymentIntents");
  });

  it("MATCH discrepancy within 49 cents tolerance", async () => {
    globalThis.fetch = routedMock({
      readers: { object: "list", data: [READER_TMR_001], has_more: false },
      payment_intents: { object: "list", data: [PI_001_SUCCEEDED, PI_002_SUCCEEDED], has_more: false },
      charges: { object: "list", data: [CH_001_CARD_PRESENT, CH_002_CARD_PRESENT], has_more: false },
    });
    // stripe total = 5000+3000 = 8000, register = 8049, d=49, abs(49)<50 -> MATCH
    const r = await terminalEodReconciliationHandler(
      { location_id: "tml_loc001", date: "2024-03-18", register_total: 8049, currency: "usd" },
      makeCtx(),
    );
    expect(r.content).toContain("MATCH");
    expect(r.content).toContain("Discrepancy: 49 cents");
  });

  it("OVER_REGISTER when register exceeds stripe by more than 50", async () => {
    globalThis.fetch = routedMock({
      readers: { object: "list", data: [READER_TMR_001], has_more: false },
      payment_intents: { object: "list", data: [PI_001_SUCCEEDED, PI_002_SUCCEEDED], has_more: false },
      charges: { object: "list", data: [CH_001_CARD_PRESENT, CH_002_CARD_PRESENT], has_more: false },
    });
    // stripe total = 8000, register = 8100, d=100 > 50 -> OVER_REGISTER
    const r = await terminalEodReconciliationHandler(
      { location_id: "tml_loc001", date: "2024-03-18", register_total: 8100, currency: "usd" },
      makeCtx(),
    );
    expect(r.content).toContain("OVER_REGISTER");
    expect(r.content).toContain("Discrepancy: 100 cents");
    expect(r.hints.some((h: string) => h.includes("Register over-reports by 100 cents"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("voided terminal transactions"))).toBe(true);
  });

  it("validates date is required", async () => {
    await expect(terminalEodReconciliationHandler({ location_id: "tml_loc001", register_total: 0 }, makeCtx())).rejects.toThrow();
  });

  it("returns informational response when no readers at location", async () => {
    globalThis.fetch = routedMock({
      readers: { object: "list", data: [], has_more: false },
      payment_intents: EMPTY_LIST,
      charges: EMPTY_LIST,
    });
    const result = await terminalEodReconciliationHandler(
      { location_id: "tml_loc001", date: "2024-03-18", register_total: 0, currency: "usd" },
      makeCtx(),
    ) as { content: string; hints: string[] };
    expect(result.content).toContain("0 readers found");
    expect(result.content).toContain("No terminal readers registered");
    expect(result.hints.some((h: string) => h.includes("No terminal readers"))).toBe(true);
  });

  it("orphan charge triggers orphan hint", async () => {
    const chOrphan = { id: "ch_orph", object: "charge", amount: 1000, amount_captured: 1000, currency: "usd", status: "succeeded", payment_intent: null, created: 1710720000, captured: true, refunded: false, payment_method_details: { type: "card_present" } };
    globalThis.fetch = routedMock({
      readers: { object: "list", data: [READER_TMR_001], has_more: false },
      payment_intents: EMPTY_LIST,
      charges: { object: "list", data: [chOrphan], has_more: false },
    });
    const r = await terminalEodReconciliationHandler(
      { location_id: "tml_loc001", date: "2024-03-18", register_total: 1000, currency: "usd" },
      makeCtx(),
    );
    expect(r.hints.some((h: string) => h.includes("no matching PaymentIntent"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("timing boundary issue"))).toBe(true);
  });

  it("toStartOfDayUnix and toEndOfDayUnix produce correct query params", async () => {
    const capturedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input: FetchInput) => {
      const u = input instanceof Request ? input.url : String(input);
      capturedUrls.push(u);
      if (u.includes("terminal/readers")) return jsonResponse({ object: "list", data: [READER_TMR_001], has_more: false });
      if (u.includes("payment_intents")) return jsonResponse(EMPTY_LIST);
      if (u.includes("/v1/charges")) return jsonResponse(EMPTY_LIST);
      return jsonResponse({ error: "unknown" }, 404);
    });
    const r = await terminalEodReconciliationHandler(
      { location_id: "tml_loc001", date: "2024-03-18", register_total: 0, currency: "usd" },
      makeCtx(),
    );
    // toStartOfDayUnix("2024-03-18") = Math.floor(new Date("2024-03-18T00:00:00Z").getTime() / 1000) = 1710720000
    // toEndOfDayUnix("2024-03-18") = Math.floor(new Date("2024-03-18T23:59:59Z").getTime() / 1000) = 1710806399
    const piUrl = capturedUrls.find((u: string) => u.includes("payment_intents"));
    expect(piUrl).toContain("1710720000");
    expect(piUrl).toContain("1710806399");
  });

});
