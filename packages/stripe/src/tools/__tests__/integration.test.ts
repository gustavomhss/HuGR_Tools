/**
 * Integration test — calls every handler against the REAL Stripe API.
 *
 * Run:
 *   STRIPE_API_KEY=sk_test_... npx vitest run src/tools/__tests__/integration.test.ts
 *
 * This file is EXCLUDED from the default `vitest run` via vitest.config.ts.
 */
import { describe, it, expect } from "vitest";
import { StripeClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
type ToolHandler = (params: Record<string, unknown>, ctx: ToolContext<StripeClient>) => Promise<{ content: string; hints?: string[] }>;

// ─── Test data IDs (populated by setup script) ───────────────────
const IDS = {
  customers: [
    "cus_UBYN9yJOx5rj2b",
    "cus_UBYNzFhkXNIDrd",
    "cus_UBYNlwu1gpRDPc",
    "cus_UBYNzhUUORQU1D",
    "cus_UBYNbFYkop55MH",
  ],
  customer_emails: [
    "customer5@hugr-test.dev",
    "customer4@hugr-test.dev",
    "customer3@hugr-test.dev",
    "customer2@hugr-test.dev",
    "customer1@hugr-test.dev",
  ],
  charges: [
    "ch_3TDBJULh0hhAZjwo3h9H1Dmo",
    "ch_3TDBJOLh0hhAZjwo30UoyjRd",
  ],
  payment_intents: [
    "pi_3TDBJBLh0hhAZjwo0RcGQZ3Y",
    "pi_3TDBJ9Lh0hhAZjwo05ku8dWp",
  ],
  subscriptions: [
    "sub_1TDBJULh0hhAZjwolwrJQcPH",
    "sub_1TDBJRLh0hhAZjwoGQvLzDBK",
    "sub_1TDBJOLh0hhAZjwo1oxB967p",
  ],
  invoices: [
    "in_1TDBJcLh0hhAZjwouOUqObI7",
    "in_1TDBJaLh0hhAZjwoZYpNgV4O",
  ],
  products: [
    "prod_UBYNI4F0KGowWd",
    "prod_UBYNwlUFPTFfZz",
    "prod_UBYNiXZdzQWras",
  ],
  prices: [
    "price_1TDBH0Lh0hhAZjwouTKnjGT2",
    "price_1TDBGyLh0hhAZjwoVm1lY9cE",
    "price_1TDBGzLh0hhAZjwoSPjEi6FH",
  ],
  disputes: ["du_1TDBJJLh0hhAZjwoQGqaPVSG"],
  coupons: ["F123d2lx", "IlOMMljr"],
  webhooks: ["we_1TDBJYLh0hhAZjwoIAYRyiHy"],
  tax_rates: [
    "txr_1TDBJfLh0hhAZjwoEIeajuyc",
    "txr_1TDBJdLh0hhAZjwoiznAdGmS",
  ],
  payment_links: ["plink_1TDBJgLh0hhAZjwoOvzdegct"],
  shipping_rates: [
    "shr_1TDBJiLh0hhAZjwokzdSiO3o",
    "shr_1TDBJhLh0hhAZjwoW0PfVi6m",
  ],
  quotes: ["qt_1TDBKYLh0hhAZjwo7K8hvoqM"],
  setup_intents: ["seti_1TDBKYLh0hhAZjwo5ncfVZMf"],
  account: "acct_1TDAg8Lh0hhAZjwo",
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
      msg.includes("resource_not_found");
    const isApiError =
      msg.includes("api_error") ||
      msg.includes("Stripe API") ||
      msg.includes("Unrecognized request") ||
      msg.includes("not set up to use");
    const isValidationError =
      msg.includes("Invalid parameter") ||
      msg.includes("validation_error");
    let status: ToolStatus;
    if (isNoData) status = "NO_DATA";
    else if (isApiError) status = "BLOCKED";
    else if (isValidationError) status = "BLOCKED";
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

describe("Stripe Integration — 50 tools against real API", { timeout: 300_000 }, () => {
  // 1
  it("tl_customer_profile_verifier", async () => {
    const r = await runTool("tl_customer_profile_verifier", customerProfileVerifierHandler, {
      customer_email: IDS.customer_emails[0],
      limit: 5,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 2
  it("tl_daily_revenue_reconciliation", async () => {
    const r = await runTool("tl_daily_revenue_reconciliation", dailyRevenueReconciliationHandler, {
      date: "2026-03-20",
      include_payment_records: false,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 3
  it("tl_account_capability_audit", async () => {
    const r = await runTool("tl_account_capability_audit", accountCapabilityAuditHandler, {});
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 4
  it("tl_account_capability_inspector", async () => {
    const r = await runTool("tl_account_capability_inspector", accountCapabilityInspectorHandler, {
      account_id: IDS.account,
    });
    expect(["PASS", "NO_DATA", "BLOCKED", "FAIL"]).toContain(r.status);
  });

  // 5 — Issuing, requires created_gte as unix timestamp
  it("tl_authorization_pattern_analysis", async () => {
    const r = await runTool("tl_authorization_pattern_analysis", authorizationPatternAnalysisHandler, {
      analysis_mode: "spend_spike",
      created_gte: WEEK_AGO,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 6 — needs Unix timestamps
  it("tl_balance_fund_flow_reconciliation", async () => {
    const r = await runTool("tl_balance_fund_flow_reconciliation", balanceFundFlowReconciliationHandler, {
      date_from: WEEK_AGO,
      date_to: NOW,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 7 — needs Unix timestamps
  it("tl_cancellation_spike_analysis", async () => {
    const r = await runTool("tl_cancellation_spike_analysis", cancellationSpikeAnalysisHandler, {
      window_start: MONTH_AGO,
      window_end: NOW,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 8 — Issuing
  it("tl_card_cancellation_verifier", async () => {
    const r = await runTool("tl_card_cancellation_verifier", cardCancellationVerifierHandler, {
      cardholder_id: "ich_test_none",
      card_id: "ic_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 9 — Issuing, needs Unix timestamp for provisioning_after
  it("tl_card_provisioning_audit", async () => {
    const r = await runTool("tl_card_provisioning_audit", cardProvisioningAuditHandler, {
      account_id: IDS.account,
      cardholder_ids: [],
      provisioning_after: MONTH_AGO,
      expected_status: "active",
      card_limit: 10,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 10 — time_from/time_to are STRING unix timestamps per schema
  it("tl_checkout_session_analyzer", async () => {
    const r = await runTool("tl_checkout_session_analyzer", checkoutSessionAnalyzerHandler, {
      mode: "conversion",
      time_from: String(WEEK_AGO),
      time_to: String(NOW),
      complaint_customer_ids: [],
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 11 — Issuing disputes
  it("tl_dispute_portfolio_review", async () => {
    const r = await runTool("tl_dispute_portfolio_review", disputePortfolioReviewHandler, {});
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 12 — needs entitlements feature
  it("tl_entitlement_rollout_verifier", async () => {
    const r = await runTool("tl_entitlement_rollout_verifier", entitlementRolloutVerifierHandler, {
      product_id: IDS.products[0],
      feature_id: "feat_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 13 — needs failed invoice
  it("tl_failed_payment_recovery", async () => {
    const r = await runTool("tl_failed_payment_recovery", failedPaymentRecoveryHandler, {
      invoice_id: IDS.invoices[0],
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 14 — Connect application fees, needs Unix timestamps
  it("tl_fee_charge_reconciliation", async () => {
    const r = await runTool("tl_fee_charge_reconciliation", feeChargeReconciliationHandler, {
      date_from: WEEK_AGO,
      date_to: NOW,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 15 — needs Unix timestamps
  it("tl_fraud_coverage_gap_analysis", async () => {
    const r = await runTool("tl_fraud_coverage_gap_analysis", fraudCoverageGapAnalysisHandler, {
      created_gte: WEEK_AGO,
      created_lte: NOW,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 16 — needs Unix timestamp
  it("tl_fraud_entity_charge_enrichment", async () => {
    const r = await runTool("tl_fraud_entity_charge_enrichment", fraudEntityChargeEnrichmentHandler, {
      created_after: WEEK_AGO,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 17
  it("tl_invoice_dispute_analyzer", async () => {
    const r = await runTool("tl_invoice_dispute_analyzer", invoiceDisputeAnalyzerHandler, {
      invoice_id: IDS.invoices[0],
      customer_id: IDS.customers[0],
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 18
  it("tl_jurisdiction_compliance_assessment", async () => {
    const r = await runTool("tl_jurisdiction_compliance_assessment", jurisdictionComplianceAssessmentHandler, {
      country: "BR",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 19 — Identity verification
  it("tl_kyc_appeal_investigation", async () => {
    const r = await runTool("tl_kyc_appeal_investigation", kycAppealInvestigationHandler, {
      customer_id: IDS.customers[0],
      session_id: "vs_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 20 — Identity verification
  it("tl_kyc_session_triage", async () => {
    const r = await runTool("tl_kyc_session_triage", kycSessionTriageHandler, {
      session_id: "vs_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 21
  it("tl_ops_charge_refund_resolver", async () => {
    const r = await runTool("tl_ops_charge_refund_resolver", opsChargeRefundResolverHandler, {
      customer_id: IDS.customers[4],
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 22
  it("tl_overdue_invoice_triage", async () => {
    const r = await runTool("tl_overdue_invoice_triage", overdueInvoiceTriageHandler, {});
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 23
  it("tl_payment_3ds_diagnosis", async () => {
    const r = await runTool("tl_payment_3ds_diagnosis", payment3dsDiagnosisHandler, {
      payment_intent_id: IDS.payment_intents[0],
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 24
  it("tl_payment_card_attribution", async () => {
    const r = await runTool("tl_payment_card_attribution", paymentCardAttributionHandler, {
      customer_id: IDS.customers[4],
      charge_id: IDS.charges[0],
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 25
  it("tl_payment_decline_triage", async () => {
    const r = await runTool("tl_payment_decline_triage", paymentDeclineTriageHandler, {
      customer_email: IDS.customer_emails[4],
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 26 — needs Unix timestamps
  it("tl_payment_failure_triage", async () => {
    const r = await runTool("tl_payment_failure_triage", paymentFailureTriageHandler, {
      created_gte: WEEK_AGO,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 27 — needs Unix timestamps
  it("tl_payment_link_revenue_attribution", async () => {
    const r = await runTool("tl_payment_link_revenue_attribution", paymentLinkRevenueAttributionHandler, {
      created_gte: MONTH_AGO,
      created_lte: NOW,
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 28
  it("tl_payment_link_setup_checker", async () => {
    const r = await runTool("tl_payment_link_setup_checker", paymentLinkSetupCheckerHandler, {
      payment_link_id: IDS.payment_links[0],
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 29 — off-Stripe records, needs Unix timestamp
  it("tl_payment_record_inspector", async () => {
    const r = await runTool("tl_payment_record_inspector", paymentRecordInspectorHandler, {
      created_after: WEEK_AGO,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 30 — needs Unix timestamps
  it("tl_period_revenue_export", async () => {
    const r = await runTool("tl_period_revenue_export", periodRevenueExportHandler, {
      period_start: WEEK_AGO,
      period_end: NOW,
      mode: "reconciliation",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 31
  it("tl_plan_config_verifier", async () => {
    const r = await runTool("tl_plan_config_verifier", planConfigVerifierHandler, {
      product_id: IDS.products[0],
      price_id: IDS.prices[0],
      expected_feature_lookup_keys: [],
      limit: 10,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 32
  it("tl_price_migration_verifier", async () => {
    const r = await runTool("tl_price_migration_verifier", priceMigrationVerifierHandler, {
      old_price_id: IDS.prices[0],
      new_price_id: IDS.prices[1],
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 33
  it("tl_promotion_code_verifier", async () => {
    const r = await runTool("tl_promotion_code_verifier", promotionCodeVerifierHandler, {
      coupon_id: IDS.coupons[0],
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 34 — needs Unix timestamps
  it("tl_quarterly_tax_reconciliation", async () => {
    const r = await runTool("tl_quarterly_tax_reconciliation", quarterlyTaxReconciliationHandler, {
      period_start: QUARTER_START,
      period_end: QUARTER_END,
      reporting_currency: "usd",
      jurisdiction: "BR",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 35
  it("tl_quote_acceptance_verifier", async () => {
    const r = await runTool("tl_quote_acceptance_verifier", quoteAcceptanceVerifierHandler, {
      quote_id: IDS.quotes[0],
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 36
  it("tl_regulatory_audit_evidence_package", async () => {
    const r = await runTool("tl_regulatory_audit_evidence_package", regulatoryAuditEvidencePackageHandler, {
      jurisdiction: "BR",
      period_start: "2026-01-01",
      period_end: "2026-03-31",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 37 — SEPA
  it("tl_sepa_flow_validator", async () => {
    const r = await runTool("tl_sepa_flow_validator", sepaFlowValidatorHandler, {
      customer_id: IDS.customers[0],
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 38
  it("tl_shipping_rate_dependency_audit", async () => {
    const r = await runTool("tl_shipping_rate_dependency_audit", shippingRateDependencyAuditHandler, {});
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // 39 — Sigma
  it("tl_sigma_query_analysis", async () => {
    const r = await runTool("tl_sigma_query_analysis", sigmaQueryAnalysisHandler, {
      report_type_id: "balance.summary.1",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 40
  it("tl_subscription_pause_verifier", async () => {
    const r = await runTool("tl_subscription_pause_verifier", subscriptionPauseVerifierHandler, {
      subscription_id: IDS.subscriptions[0],
    });
    expect(["PASS", "NO_DATA", "BLOCKED", "FAIL"]).toContain(r.status);
  });

  // 41 — needs tax transaction
  it("tl_tax_dispute_audit", async () => {
    const r = await runTool("tl_tax_dispute_audit", taxDisputeAuditHandler, {
      invoice_id: IDS.invoices[0],
      tax_transaction_id: "tax_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 42
  it("tl_tax_rate_readiness_check", async () => {
    const r = await runTool("tl_tax_rate_readiness_check", taxRateReadinessCheckHandler, {
      country: "BR",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 43 — Terminal
  it("tl_terminal_eod_reconciliation", async () => {
    const r = await runTool("tl_terminal_eod_reconciliation", terminalEodReconciliationHandler, {
      location_id: "tml_test_none",
      date: "2026-03-20",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 44 — Terminal
  it("tl_terminal_fleet_audit", async () => {
    const r = await runTool("tl_terminal_fleet_audit", terminalFleetAuditHandler, {
      location_id: "tml_test_none",
      corporate_config_id: "tmc_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 45 — Terminal
  it("tl_terminal_reader_status", async () => {
    const r = await runTool("tl_terminal_reader_status", terminalReaderStatusHandler, {
      reader_id: "tmr_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 46 — Issuing disputes
  it("tl_transaction_dispute_evidence_chain", async () => {
    const r = await runTool("tl_transaction_dispute_evidence_chain", transactionDisputeEvidenceChainHandler, {});
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 47 — Connect transfers
  it("tl_transfer_reversal_context", async () => {
    const r = await runTool("tl_transfer_reversal_context", transferReversalContextHandler, {
      transfer_id: "tr_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 48 — Treasury
  it("tl_treasury_outbound_failure_analysis", async () => {
    const r = await runTool("tl_treasury_outbound_failure_analysis", treasuryOutboundFailureAnalysisHandler, {
      financial_account_id: "fa_test_none",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 49 — Treasury
  it("tl_treasury_provisioning_check", async () => {
    const r = await runTool("tl_treasury_provisioning_check", treasuryProvisioningCheckHandler, {
      account_id: IDS.account,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // 50
  it("tl_webhook_health_investigation", async () => {
    const r = await runTool("tl_webhook_health_investigation", webhookHealthInvestigationHandler, {
      webhook_endpoint_id: IDS.webhooks[0],
    });
    expect(["PASS", "NO_DATA"]).toContain(r.status);
  });

  // Summary report
  it("SUMMARY — print report", () => {
    console.log("\n" + "=".repeat(90));
    console.log("  STRIPE TOOLKIT INTEGRATION REPORT");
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
