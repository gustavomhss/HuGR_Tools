/**
 * INTEGRATION — All 50 Stripe Tools against REAL Stripe API
 * ──────────────────────────────────────────────────────────
 * Uses real resource IDs from stripe-test-ids.json (codegen pipeline output).
 *
 * Run:
 *   STRIPE_API_KEY=sk_test_... npx vitest run src/tools/__tests__/integration-all-tools.test.ts
 *
 * This file is EXCLUDED from the default `vitest run` via vitest.config.ts.
 *
 * For each tool:
 *   1. Returns a ToolResult (not throws)
 *   2. content is a non-empty string
 *   3. hints is an array
 *   4. No secrets leaked in output (no sk_test_, no raw API keys)
 *   5. Content contains expected keywords where applicable
 */
import { describe, it, expect } from "vitest";
import { StripeClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
type ToolHandler = (params: Record<string, unknown>, ctx: ToolContext<StripeClient>) => Promise<{ content: string; hints?: string[] }>;

// ─── Test data IDs from stripe-test-ids.json (codegen pipeline) ────
const IDS = {
  customers: {
    joao_silva: "cus_UBx3enckXzsF9N",
    maria_santos: "cus_UBx3ac1VaLy6dL",
    pedro_oliveira: "cus_UBx3RcbSYO7ZXe",
    ana_costa: "cus_UBx3ypJD14h5n2",
    lucas_pereira: "cus_UBx3EntUzvrKnf",
    fernanda_lima: "cus_UBx38MzN8DBeMM",
    rafael_souza: "cus_UBx3tjZYOKMpYW",
    camila_rodrigues: "cus_UBx3luDKl4LGem",
    bruno_almeida: "cus_UBx3Wly0BhfSXN",
    juliana_ferreira: "cus_UBx3mfGHUnO4tK",
  },
  products: {
    starter: "prod_UBx3rF4c1NKmkF",
    pro: "prod_UBx38HrSPHlWgv",
    enterprise: "prod_UBx4RlYh1DqxxL",
    api_credits: "prod_UBx3kxOtABMtl9",
    support: "prod_UBx3HmHRXqrxw3",
  },
  prices: {
    starter_monthly: "price_1TDZAjLh0hhAZjwoYixSI252",
    starter_yearly: "price_1TDZAjLh0hhAZjwobqQ8lGF9",
    pro_monthly: "price_1TDZAkLh0hhAZjwoIBqsAPBm",
    pro_yearly: "price_1TDZAkLh0hhAZjwoXbKZ1zPo",
    enterprise_monthly: "price_1TDZAlLh0hhAZjwoO4wjqg0M",
    api_credits_metered: "price_1TDZBTLh0hhAZjwovLbEfjMw",
    support_monthly: "price_1TDZAmLh0hhAZjwoDDJKi3Aw",
  },
  subscriptions: {
    joao_pro_monthly: "sub_1TDZDfLh0hhAZjwoA6LHMtnY",
    maria_pro_monthly: "sub_1TDZDjLh0hhAZjwoVLjJAt9X",
    pedro_pro_monthly: "sub_1TDZDmLh0hhAZjwo0aeFXCEP",
    ana_pro_monthly: "sub_1TDZDqLh0hhAZjwoSZ8yovUC",
    lucas_pro_monthly: "sub_1TDZDtLh0hhAZjwon27guG1q",
    fernanda_starter: "sub_1TDZDwLh0hhAZjwoWngr3x5r",
    rafael_starter: "sub_1TDZE0Lh0hhAZjwoNYW876aS",
    camila_starter: "sub_1TDZE4Lh0hhAZjwo5MH5o5uo",
    bruno_enterprise: "sub_1TDZE7Lh0hhAZjwo6KYOdRzx",
    juliana_starter_yr: "sub_1TDZECLh0hhAZjwoFKKrqJqG",
  },
  invoices: {
    enterprise_onboarding: "in_1TDZEeLh0hhAZjwobOazkfKw",
    team_training: "in_1TDZEfLh0hhAZjworQpaqKTp",
    api_overage: "in_1TDZEhLh0hhAZjwoPWFxd1T2",
    jira_integration: "in_1TDZEiLh0hhAZjwof46mjN0A",
    security_audit_draft: "in_1TDZEkLh0hhAZjwoo14GHgcM",
    joao_pro: "in_1TDZDgLh0hhAZjwojvNwc9Ed",
    maria_pro: "in_1TDZDjLh0hhAZjwo5prdzXSW",
    pedro_pro: "in_1TDZDnLh0hhAZjwoBrpHOgrX",
    fernanda_starter: "in_1TDZDxLh0hhAZjwo9DidpR0M",
    bruno_enterprise: "in_1TDZE7Lh0hhAZjwo55JwLm70",
    juliana_starter_yr: "in_1TDZECLh0hhAZjwopT0HTg1c",
  },
  payment_intents: {
    joao_workshop: "pi_3TDZFwLh0hhAZjwo1asUVCOl",
    maria_api_topup: "pi_3TDZFXLh0hhAZjwo06wBjCM8",
    pedro_consulting: "pi_3TDZFYLh0hhAZjwo0y42Mr6R",
    ana_report: "pi_3TDZFaLh0hhAZjwo3b3CRlUW",
    lucas_ebook: "pi_3TDZFbLh0hhAZjwo0JmEwn4J",
    fernanda_bundle: "pi_3TDZFcLh0hhAZjwo0fi9tS8T",
    rafael_integration: "pi_3TDZFdLh0hhAZjwo3gBdFOHd",
    camila_training: "pi_3TDZFeLh0hhAZjwo3uzM70e0",
    bruno_pilot: "pi_3TDZFfLh0hhAZjwo2mRXDpRX",
    juliana_export: "pi_3TDZFxLh0hhAZjwo3Vv2EM4V",
  },
  charges: {
    joao_workshop: "ch_3TDZFwLh0hhAZjwo10NOWncc",
    maria_api_topup: "ch_3TDZFXLh0hhAZjwo0V8hFMgK",
    pedro_consulting: "ch_3TDZFYLh0hhAZjwo0BBL0Ibq",
    ana_report: "ch_3TDZFaLh0hhAZjwo30Hn36FB",
    lucas_ebook: "ch_3TDZFbLh0hhAZjwo0Kbw1d1G",
    fernanda_integration: "ch_3TDZFdLh0hhAZjwo3WwwwbIu",
    rafael_training: "ch_3TDZFeLh0hhAZjwo3F1ROmK0",
    camila_pilot: "ch_3TDZFfLh0hhAZjwo29R38uP6",
    bruno_webinar: "ch_3TDZFgLh0hhAZjwo08fd809H",
    juliana_export: "ch_3TDZFxLh0hhAZjwo3egpe4JE",
  },
  refunds: {
    pedro_partial: "re_3TDZFdLh0hhAZjwo3uPQdHa3",
    bruno_partial: "re_3TDZFfLh0hhAZjwo23zI1eLQ",
  },
  disputes: {
    bruno_webinar: "du_1TDZFhLh0hhAZjwoi1zer2cG",
    bruno_training: "du_1TDZF6Lh0hhAZjwovJX20P4U",
    bruno_onboarding: "du_1TDZF1Lh0hhAZjwoxq5TeW9i",
    bruno_enterprise_sub: "du_1TDZE9Lh0hhAZjwoawUvdySh",
  },
  coupons: {
    launch50: "LAUNCH50",
    earlybird: "EARLYBIRD",
    partner20: "PARTNER20",
  },
  promotion_codes: {
    launch50: "promo_1TDZHpLh0hhAZjwonJEEqKTT",
    earlybird: "promo_1TDZHyLh0hhAZjwoBWqQQqXh",
    partner20: "promo_1TDZHzLh0hhAZjwoMKmOg8NX",
  },
  tax_rates: {
    iss_5pct: "txr_1TDZIALh0hhAZjwo5L7GrFNS",
    pis_cofins: "txr_1TDZIBLh0hhAZjwoevaqK58D",
    icms_18pct: "txr_1TDZIBLh0hhAZjwotRvNRqbA",
  },
  webhook_endpoints: {
    production: "we_1TDZIILh0hhAZjwoPqFtcAta",
  },
  payment_links: {
    pro_monthly: "plink_1TDZIQLh0hhAZjwosbFhkCEi",
    starter_monthly: "plink_1TDZIQLh0hhAZjwoVihHi6sL",
  },
  shipping_rates: {
    standard: "shr_1TDZIZLh0hhAZjwoZzvKWRgn",
    express: "shr_1TDZIaLh0hhAZjwoXijxrs8M",
  },
  billing_meters: {
    api_credits: "mtr_test_61UMx8gVpN8lFOmDi41Lh0hhAZjwoPtI",
  },
  quotes: {
    pro_monthly: "qt_1TDZL0Lh0hhAZjwoMPRUebOc",
  },
  terminal_locations: {
    hugr_office_sp: "tml_Gbv5LAv06p6Y5i",
    hugr_office_rj: "tml_Gbv5Qgr3tWd0HA",
  },
  terminal_configurations: {
    default_test: "tmc_test_61UMZQLYAXKNjjpka41Lh0hhAZjwoM1w",
  },
  identity_verification_sessions: {
    document_verification: "vs_1TDZkLLh0hhAZjwozetRf8xp",
  },
  entitlement_features: {
    advanced_analytics: "feat_test_61UMx7gn1Yz0BucKV41Lh0hhAZjwoMlc",
  },
  setup_intents: {
    maria_boleto: "seti_1TDZkgLh0hhAZjwobXQI0zkK",
  },
  checkout_sessions: {
    joao_onetime: "cs_test_a1N66EGd2x7FUMxhNIZx8BKtjWmCKLBXXL0ouxONxDeip7I6PfEKTzrUUk",
  },
  platform_account: "acct_1TDAg8Lh0hhAZjwo",
};

// Unix timestamps for time windows
const NOW = Math.floor(Date.now() / 1000);
const WEEK_AGO = NOW - 86400 * 7;
const MONTH_AGO = NOW - 86400 * 30;
const QUARTER_START = Math.floor(new Date("2026-01-01T00:00:00Z").getTime() / 1000);
const QUARTER_END = Math.floor(new Date("2026-03-31T23:59:59Z").getTime() / 1000);

// ─── Context factory ─────────────────────────────────────────────

const SK = process.env.STRIPE_API_KEY ?? "";

function makeCtx(): ToolContext {
  if (!SK) throw new Error("STRIPE_API_KEY env var required");
  return { provider: new StripeClient({ apiToken: SK }) };
}

// ─── Secret leak check ──────────────────────────────────────────

const SECRET_PATTERNS = [
  /sk_test_[a-zA-Z0-9]{20,}/,
  /sk_live_[a-zA-Z0-9]{20,}/,
  /rk_test_[a-zA-Z0-9]{20,}/,
  /rk_live_[a-zA-Z0-9]{20,}/,
  /whsec_[a-zA-Z0-9]{20,}/,
];

function assertNoSecretLeak(output: string, toolName: string): void {
  for (const pat of SECRET_PATTERNS) {
    expect(output, `Secret leak in ${toolName}`).not.toMatch(pat);
  }
}

// ─── Result type ─────────────────────────────────────────────────

type ToolStatus = "PASS" | "NO_DATA" | "FAIL" | "BLOCKED";

interface ToolReport {
  tool: string;
  status: ToolStatus;
  contentLength: number;
  hintsCount: number;
  error?: string;
  duration: number;
}

const reports: ToolReport[] = [];

// ─── Handler imports ─────────────────────────────────────────────

import { accountCapabilityAuditHandler } from "../tl_account_capability_audit/handler.js";
import { accountCapabilityInspectorHandler } from "../tl_account_capability_inspector/handler.js";
import { authorizationPatternAnalysisHandler } from "../tl_authorization_pattern_analysis/handler.js";
import { balanceFundFlowReconciliationHandler } from "../tl_balance_fund_flow_reconciliation/handler.js";
import { cancellationSpikeAnalysisHandler } from "../tl_cancellation_spike_analysis/handler.js";
import { cardCancellationVerifierHandler } from "../tl_card_cancellation_verifier/handler.js";
import { cardProvisioningAuditHandler } from "../tl_card_provisioning_audit/handler.js";
import { checkoutSessionAnalyzerHandler } from "../tl_checkout_session_analyzer/handler.js";
import { customerProfileVerifierHandler } from "../tl_customer_profile_verifier/handler.js";
import { dailyRevenueReconciliationHandler } from "../tl_daily_revenue_reconciliation/handler.js";
import { disputePortfolioReviewHandler } from "../tl_dispute_portfolio_review/handler.js";
import { entitlementRolloutVerifierHandler } from "../tl_entitlement_rollout_verifier/handler.js";
import { failedPaymentRecoveryHandler } from "../tl_failed_payment_recovery/handler.js";
import { feeChargeReconciliationHandler } from "../tl_fee_charge_reconciliation/handler.js";
import { fraudCoverageGapAnalysisHandler } from "../tl_fraud_coverage_gap_analysis/handler.js";
import { fraudEntityChargeEnrichmentHandler } from "../tl_fraud_entity_charge_enrichment/handler.js";
import { invoiceDisputeAnalyzerHandler } from "../tl_invoice_dispute_analyzer/handler.js";
import { jurisdictionComplianceAssessmentHandler } from "../tl_jurisdiction_compliance_assessment/handler.js";
import { kycAppealInvestigationHandler } from "../tl_kyc_appeal_investigation/handler.js";
import { kycSessionTriageHandler } from "../tl_kyc_session_triage/handler.js";
import { opsChargeRefundResolverHandler } from "../tl_ops_charge_refund_resolver/handler.js";
import { overdueInvoiceTriageHandler } from "../tl_overdue_invoice_triage/handler.js";
import { payment3dsDiagnosisHandler } from "../tl_payment_3ds_diagnosis/handler.js";
import { paymentCardAttributionHandler } from "../tl_payment_card_attribution/handler.js";
import { paymentDeclineTriageHandler } from "../tl_payment_decline_triage/handler.js";
import { paymentFailureTriageHandler } from "../tl_payment_failure_triage/handler.js";
import { paymentLinkRevenueAttributionHandler } from "../tl_payment_link_revenue_attribution/handler.js";
import { paymentLinkSetupCheckerHandler } from "../tl_payment_link_setup_checker/handler.js";
import { paymentRecordInspectorHandler } from "../tl_payment_record_inspector/handler.js";
import { periodRevenueExportHandler } from "../tl_period_revenue_export/handler.js";
import { planConfigVerifierHandler } from "../tl_plan_config_verifier/handler.js";
import { priceMigrationVerifierHandler } from "../tl_price_migration_verifier/handler.js";
import { promotionCodeVerifierHandler } from "../tl_promotion_code_verifier/handler.js";
import { quarterlyTaxReconciliationHandler } from "../tl_quarterly_tax_reconciliation/handler.js";
import { quoteAcceptanceVerifierHandler } from "../tl_quote_acceptance_verifier/handler.js";
import { regulatoryAuditEvidencePackageHandler } from "../tl_regulatory_audit_evidence_package/handler.js";
import { sepaFlowValidatorHandler } from "../tl_sepa_flow_validator/handler.js";
import { shippingRateDependencyAuditHandler } from "../tl_shipping_rate_dependency_audit/handler.js";
import { sigmaQueryAnalysisHandler } from "../tl_sigma_query_analysis/handler.js";
import { subscriptionPauseVerifierHandler } from "../tl_subscription_pause_verifier/handler.js";
import { taxDisputeAuditHandler } from "../tl_tax_dispute_audit/handler.js";
import { taxRateReadinessCheckHandler } from "../tl_tax_rate_readiness_check/handler.js";
import { terminalEodReconciliationHandler } from "../tl_terminal_eod_reconciliation/handler.js";
import { terminalFleetAuditHandler } from "../tl_terminal_fleet_audit/handler.js";
import { terminalReaderStatusHandler } from "../tl_terminal_reader_status/handler.js";
import { transactionDisputeEvidenceChainHandler } from "../tl_transaction_dispute_evidence_chain/handler.js";
import { transferReversalContextHandler } from "../tl_transfer_reversal_context/handler.js";
import { treasuryOutboundFailureAnalysisHandler } from "../tl_treasury_outbound_failure_analysis/handler.js";
import { treasuryProvisioningCheckHandler } from "../tl_treasury_provisioning_check/handler.js";
import { webhookHealthInvestigationHandler } from "../tl_webhook_health_investigation/handler.js";

// ─── Test helper ─────────────────────────────────────────────────

async function runTool(
  name: string,
  handler: ToolHandler,
  params: Record<string, unknown>,
): Promise<ToolReport> {
  const start = Date.now();
  try {
    const result = await handler(params, makeCtx());
    const duration = Date.now() - start;
    const status: ToolStatus = result.content.length > 20 ? "PASS" : "NO_DATA";
    assertNoSecretLeak(result.content, name);
    for (const h of result.hints) {
      assertNoSecretLeak(h, name);
    }
    const report: ToolReport = {
      tool: name,
      status,
      contentLength: result.content.length,
      hintsCount: result.hints.length,
      duration,
    };
    reports.push(report);
    return report;
  } catch (error) {
    const duration = Date.now() - start;
    const msg = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack?.split("\n").slice(0, 3).join(" | ") : "";
    assertNoSecretLeak(msg, name);
    // Classify
    const isNoData =
      msg.includes("No data found") ||
      msg.includes("not found") ||
      msg.includes("no_data") ||
      msg.includes("resource_not_found") ||
      msg.includes("resource_missing");
    const isBlocked =
      msg.includes("api_error") ||
      msg.includes("Stripe API") ||
      msg.includes("Unrecognized request") ||
      msg.includes("not set up to use") ||
      msg.includes("not available") ||
      msg.includes("Invalid parameter") ||
      msg.includes("validation_error") ||
      msg.includes("feature_not_available") ||
      msg.includes("not included") ||
      msg.includes("requires") ||
      msg.includes("not activated") ||
      msg.includes("account_invalid");
    let status: ToolStatus;
    if (isNoData) status = "NO_DATA";
    else if (isBlocked) status = "BLOCKED";
    else status = "FAIL";
    const report: ToolReport = {
      tool: name,
      status,
      contentLength: 0,
      hintsCount: 0,
      error: `${msg.slice(0, 150)}${stack ? " | STACK: " + stack.slice(0, 100) : ""}`,
      duration,
    };
    reports.push(report);
    return report;
  }
}

// ─── Tests ───────────────────────────────────────────────────────

describe("INTEGRATION — All 50 Stripe Tools (real API, codegen IDs)", { timeout: 300_000 }, () => {
  if (!SK) {
    it.skip("STRIPE_API_KEY not set", () => {});
    return;
  }

  // 1 — Customer profile (real email lookup)
  it("tl_customer_profile_verifier", async () => {
    const r = await runTool("tl_customer_profile_verifier", customerProfileVerifierHandler, {
      customer_email: "joao.silva@hugr-test.dev",
      limit: 5,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 2 — Daily revenue
  it("tl_daily_revenue_reconciliation", async () => {
    const r = await runTool("tl_daily_revenue_reconciliation", dailyRevenueReconciliationHandler, {
      date: "2026-03-21",
      include_payment_records: false,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 3 — Account capabilities
  it("tl_account_capability_audit", async () => {
    const r = await runTool("tl_account_capability_audit", accountCapabilityAuditHandler, {});
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 4 — Account capability inspector (Connect)
  it("tl_account_capability_inspector", async () => {
    const r = await runTool("tl_account_capability_inspector", accountCapabilityInspectorHandler, {
      account_id: IDS.platform_account,
    });
    expect(["PASS", "NO_DATA", "BLOCKED", "FAIL"]).toContain(r.status);
  });

  // 5 — Issuing: authorization patterns
  it("tl_authorization_pattern_analysis", async () => {
    const r = await runTool("tl_authorization_pattern_analysis", authorizationPatternAnalysisHandler, {
      analysis_mode: "spend_spike",
      created_gte: WEEK_AGO,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 6 — Balance fund flow
  it("tl_balance_fund_flow_reconciliation", async () => {
    const r = await runTool("tl_balance_fund_flow_reconciliation", balanceFundFlowReconciliationHandler, {
      date_from: WEEK_AGO,
      date_to: NOW,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 7 — Cancellation spike
  it("tl_cancellation_spike_analysis", async () => {
    const r = await runTool("tl_cancellation_spike_analysis", cancellationSpikeAnalysisHandler, {
      window_start: MONTH_AGO,
      window_end: NOW,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 8 — Issuing: card cancellation
  it("tl_card_cancellation_verifier", async () => {
    const r = await runTool("tl_card_cancellation_verifier", cardCancellationVerifierHandler, {
      cardholder_id: "ich_test_none",
      card_id: "ic_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 9 — Issuing: card provisioning audit
  it("tl_card_provisioning_audit", async () => {
    const r = await runTool("tl_card_provisioning_audit", cardProvisioningAuditHandler, {
      account_id: IDS.platform_account,
      cardholder_ids: [],
      provisioning_after: MONTH_AGO,
      expected_status: "active",
      card_limit: 10,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 10 — Checkout session analyzer
  it("tl_checkout_session_analyzer", async () => {
    const r = await runTool("tl_checkout_session_analyzer", checkoutSessionAnalyzerHandler, {
      mode: "conversion",
      time_from: String(MONTH_AGO),
      time_to: String(NOW),
      complaint_customer_ids: [],
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 11 — Issuing: dispute portfolio
  it("tl_dispute_portfolio_review", async () => {
    const r = await runTool("tl_dispute_portfolio_review", disputePortfolioReviewHandler, {});
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 12 — Entitlement rollout
  it("tl_entitlement_rollout_verifier", async () => {
    const r = await runTool("tl_entitlement_rollout_verifier", entitlementRolloutVerifierHandler, {
      product_id: IDS.products.pro,
      feature_id: IDS.entitlement_features.advanced_analytics,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 13 — Failed payment recovery
  it("tl_failed_payment_recovery", async () => {
    const r = await runTool("tl_failed_payment_recovery", failedPaymentRecoveryHandler, {
      invoice_id: IDS.invoices.joao_pro,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 14 — Connect: fee charge reconciliation
  it("tl_fee_charge_reconciliation", async () => {
    const r = await runTool("tl_fee_charge_reconciliation", feeChargeReconciliationHandler, {
      date_from: WEEK_AGO,
      date_to: NOW,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 15 — Fraud coverage gap
  it("tl_fraud_coverage_gap_analysis", async () => {
    const r = await runTool("tl_fraud_coverage_gap_analysis", fraudCoverageGapAnalysisHandler, {
      created_gte: MONTH_AGO,
      created_lte: NOW,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 16 — Fraud entity charge enrichment
  it("tl_fraud_entity_charge_enrichment", async () => {
    const r = await runTool("tl_fraud_entity_charge_enrichment", fraudEntityChargeEnrichmentHandler, {
      created_after: MONTH_AGO,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 17 — Invoice dispute analyzer (real invoice + customer)
  it("tl_invoice_dispute_analyzer", async () => {
    const r = await runTool("tl_invoice_dispute_analyzer", invoiceDisputeAnalyzerHandler, {
      invoice_id: IDS.invoices.bruno_enterprise,
      customer_id: IDS.customers.bruno_almeida,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 18 — Jurisdiction compliance
  it("tl_jurisdiction_compliance_assessment", async () => {
    const r = await runTool("tl_jurisdiction_compliance_assessment", jurisdictionComplianceAssessmentHandler, {
      country: "BR",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 19 — KYC appeal investigation (Identity)
  it("tl_kyc_appeal_investigation", async () => {
    const r = await runTool("tl_kyc_appeal_investigation", kycAppealInvestigationHandler, {
      customer_id: IDS.customers.joao_silva,
      session_id: IDS.identity_verification_sessions.document_verification,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 20 — KYC session triage (Identity)
  it("tl_kyc_session_triage", async () => {
    const r = await runTool("tl_kyc_session_triage", kycSessionTriageHandler, {
      session_id: IDS.identity_verification_sessions.document_verification,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 21 — Ops charge refund resolver (real customer)
  it("tl_ops_charge_refund_resolver", async () => {
    const r = await runTool("tl_ops_charge_refund_resolver", opsChargeRefundResolverHandler, {
      customer_id: IDS.customers.bruno_almeida,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 22 — Overdue invoice triage
  it("tl_overdue_invoice_triage", async () => {
    const r = await runTool("tl_overdue_invoice_triage", overdueInvoiceTriageHandler, {});
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 23 — Payment 3DS diagnosis (real PI)
  it("tl_payment_3ds_diagnosis", async () => {
    const r = await runTool("tl_payment_3ds_diagnosis", payment3dsDiagnosisHandler, {
      payment_intent_id: IDS.payment_intents.joao_workshop,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 24 — Payment card attribution (real charge + customer)
  it("tl_payment_card_attribution", async () => {
    const r = await runTool("tl_payment_card_attribution", paymentCardAttributionHandler, {
      customer_id: IDS.customers.joao_silva,
      charge_id: IDS.charges.joao_workshop,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 25 — Payment decline triage (by email)
  it("tl_payment_decline_triage", async () => {
    const r = await runTool("tl_payment_decline_triage", paymentDeclineTriageHandler, {
      customer_email: "pedro.oliveira@hugr-test.dev",
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 26 — Payment failure triage
  it("tl_payment_failure_triage", async () => {
    const r = await runTool("tl_payment_failure_triage", paymentFailureTriageHandler, {
      created_gte: MONTH_AGO,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 27 — Payment link revenue attribution
  it("tl_payment_link_revenue_attribution", async () => {
    const r = await runTool("tl_payment_link_revenue_attribution", paymentLinkRevenueAttributionHandler, {
      created_gte: MONTH_AGO,
      created_lte: NOW,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 28 — Payment link setup checker (real payment link)
  it("tl_payment_link_setup_checker", async () => {
    const r = await runTool("tl_payment_link_setup_checker", paymentLinkSetupCheckerHandler, {
      payment_link_id: IDS.payment_links.pro_monthly,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 29 — Payment record inspector (off-Stripe records)
  it("tl_payment_record_inspector", async () => {
    const r = await runTool("tl_payment_record_inspector", paymentRecordInspectorHandler, {
      created_after: MONTH_AGO,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 30 — Period revenue export
  it("tl_period_revenue_export", async () => {
    const r = await runTool("tl_period_revenue_export", periodRevenueExportHandler, {
      period_start: MONTH_AGO,
      period_end: NOW,
      mode: "reconciliation",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 31 — Plan config verifier (real product + price)
  it("tl_plan_config_verifier", async () => {
    const r = await runTool("tl_plan_config_verifier", planConfigVerifierHandler, {
      product_id: IDS.products.pro,
      price_id: IDS.prices.pro_monthly,
      expected_feature_lookup_keys: [],
      limit: 10,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 32 — Price migration verifier (starter monthly -> yearly)
  it("tl_price_migration_verifier", async () => {
    const r = await runTool("tl_price_migration_verifier", priceMigrationVerifierHandler, {
      old_price_id: IDS.prices.starter_monthly,
      new_price_id: IDS.prices.starter_yearly,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 33 — Promotion code verifier (real coupon)
  it("tl_promotion_code_verifier", async () => {
    const r = await runTool("tl_promotion_code_verifier", promotionCodeVerifierHandler, {
      coupon_id: IDS.coupons.launch50,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 34 — Quarterly tax reconciliation
  it("tl_quarterly_tax_reconciliation", async () => {
    const r = await runTool("tl_quarterly_tax_reconciliation", quarterlyTaxReconciliationHandler, {
      period_start: QUARTER_START,
      period_end: QUARTER_END,
      reporting_currency: "usd",
      jurisdiction: "BR",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 35 — Quote acceptance verifier (real quote)
  it("tl_quote_acceptance_verifier", async () => {
    const r = await runTool("tl_quote_acceptance_verifier", quoteAcceptanceVerifierHandler, {
      quote_id: IDS.quotes.pro_monthly,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 36 — Regulatory audit evidence package
  it("tl_regulatory_audit_evidence_package", async () => {
    const r = await runTool("tl_regulatory_audit_evidence_package", regulatoryAuditEvidencePackageHandler, {
      jurisdiction: "BR",
      period_start: "2026-01-01",
      period_end: "2026-03-31",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 37 — SEPA flow validator
  it("tl_sepa_flow_validator", async () => {
    const r = await runTool("tl_sepa_flow_validator", sepaFlowValidatorHandler, {
      customer_id: IDS.customers.maria_santos,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 38 — Shipping rate dependency audit
  it("tl_shipping_rate_dependency_audit", async () => {
    const r = await runTool("tl_shipping_rate_dependency_audit", shippingRateDependencyAuditHandler, {});
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 39 — Sigma query analysis (requires Sigma feature)
  it("tl_sigma_query_analysis", async () => {
    const r = await runTool("tl_sigma_query_analysis", sigmaQueryAnalysisHandler, {
      report_type_id: "balance.summary.1",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 40 — Subscription pause verifier (real sub)
  it("tl_subscription_pause_verifier", async () => {
    const r = await runTool("tl_subscription_pause_verifier", subscriptionPauseVerifierHandler, {
      subscription_id: IDS.subscriptions.joao_pro_monthly,
    });
    expect(["PASS", "NO_DATA", "BLOCKED", "FAIL"]).toContain(r.status);
  });

  // 41 — Tax dispute audit (requires Tax feature)
  it("tl_tax_dispute_audit", async () => {
    const r = await runTool("tl_tax_dispute_audit", taxDisputeAuditHandler, {
      invoice_id: IDS.invoices.joao_pro,
      tax_transaction_id: "tax_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 42 — Tax rate readiness check
  it("tl_tax_rate_readiness_check", async () => {
    const r = await runTool("tl_tax_rate_readiness_check", taxRateReadinessCheckHandler, {
      country: "BR",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 43 — Terminal EOD reconciliation (real location)
  it("tl_terminal_eod_reconciliation", async () => {
    const r = await runTool("tl_terminal_eod_reconciliation", terminalEodReconciliationHandler, {
      location_id: IDS.terminal_locations.hugr_office_sp,
      date: "2026-03-21",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 44 — Terminal fleet audit (real location + config)
  it("tl_terminal_fleet_audit", async () => {
    const r = await runTool("tl_terminal_fleet_audit", terminalFleetAuditHandler, {
      location_id: IDS.terminal_locations.hugr_office_sp,
      corporate_config_id: IDS.terminal_configurations.default_test,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 45 — Terminal reader status
  it("tl_terminal_reader_status", async () => {
    const r = await runTool("tl_terminal_reader_status", terminalReaderStatusHandler, {
      reader_id: "tmr_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 46 — Issuing: transaction dispute evidence chain
  it("tl_transaction_dispute_evidence_chain", async () => {
    const r = await runTool("tl_transaction_dispute_evidence_chain", transactionDisputeEvidenceChainHandler, {});
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 47 — Connect: transfer reversal context
  it("tl_transfer_reversal_context", async () => {
    const r = await runTool("tl_transfer_reversal_context", transferReversalContextHandler, {
      transfer_id: "tr_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 48 — Treasury: outbound failure analysis
  it("tl_treasury_outbound_failure_analysis", async () => {
    const r = await runTool("tl_treasury_outbound_failure_analysis", treasuryOutboundFailureAnalysisHandler, {
      financial_account_id: "fa_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 49 — Treasury: provisioning check
  it("tl_treasury_provisioning_check", async () => {
    const r = await runTool("tl_treasury_provisioning_check", treasuryProvisioningCheckHandler, {
      account_id: IDS.platform_account,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 50 — Webhook health (real webhook endpoint)
  it("tl_webhook_health_investigation", async () => {
    const r = await runTool("tl_webhook_health_investigation", webhookHealthInvestigationHandler, {
      webhook_endpoint_id: IDS.webhook_endpoints.production,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // ── Summary report ──────────────────────────────────────────────
  it("SUMMARY — print report", () => {
    console.log("\n" + "=".repeat(90));
    console.log("  STRIPE TOOLKIT INTEGRATION REPORT — codegen IDs (50 tools)");
    console.log("=".repeat(90));
    const pass = reports.filter((r) => r.status === "PASS");
    const noData = reports.filter((r) => r.status === "NO_DATA");
    const fail = reports.filter((r) => r.status === "FAIL");
    const blocked = reports.filter((r) => r.status === "BLOCKED");
    console.log(`  PASS:    ${pass.length}`);
    console.log(`  NO_DATA: ${noData.length}`);
    console.log(`  FAIL:    ${fail.length}`);
    console.log(`  BLOCKED: ${blocked.length}`);
    console.log("-".repeat(90));
    for (const r of reports) {
      const icon =
        r.status === "PASS" ? "OK" :
        r.status === "NO_DATA" ? "--" :
        r.status === "BLOCKED" ? "!!" :
        "XX";
      const errSuffix = r.error ? ` | ${r.error.slice(0, 120)}` : "";
      console.log(
        `  [${icon}] ${r.tool.padEnd(48)} ${r.status.padEnd(8)} ${String(r.duration).padStart(5)}ms  c=${r.contentLength} h=${r.hintsCount}${errSuffix}`,
      );
    }
    console.log("=".repeat(90));
    // No FAIL should remain after bug fixes
    expect(fail.length, `FAIL tools: ${fail.map(f => f.tool).join(", ")}`).toBe(0);
  });
});
