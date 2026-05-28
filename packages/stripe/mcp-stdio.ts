#!/usr/bin/env npx tsx
/**
 * Stripe MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   STRIPE_API_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add stripe -- npx tsx /path/to/mcp-stdio.ts
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 50 tool handlers
import { accountCapabilityAuditHandler } from "./src/tools/tl_account_capability_audit/handler.js";
import { accountCapabilityInspectorHandler } from "./src/tools/tl_account_capability_inspector/handler.js";
import { authorizationPatternAnalysisHandler } from "./src/tools/tl_authorization_pattern_analysis/handler.js";
import { balanceFundFlowReconciliationHandler } from "./src/tools/tl_balance_fund_flow_reconciliation/handler.js";
import { cancellationSpikeAnalysisHandler } from "./src/tools/tl_cancellation_spike_analysis/handler.js";
import { cardCancellationVerifierHandler } from "./src/tools/tl_card_cancellation_verifier/handler.js";
import { cardProvisioningAuditHandler } from "./src/tools/tl_card_provisioning_audit/handler.js";
import { checkoutSessionAnalyzerHandler } from "./src/tools/tl_checkout_session_analyzer/handler.js";
import { customerProfileVerifierHandler } from "./src/tools/tl_customer_profile_verifier/handler.js";
import { dailyRevenueReconciliationHandler } from "./src/tools/tl_daily_revenue_reconciliation/handler.js";
import { disputePortfolioReviewHandler } from "./src/tools/tl_dispute_portfolio_review/handler.js";
import { entitlementRolloutVerifierHandler } from "./src/tools/tl_entitlement_rollout_verifier/handler.js";
import { failedPaymentRecoveryHandler } from "./src/tools/tl_failed_payment_recovery/handler.js";
import { feeChargeReconciliationHandler } from "./src/tools/tl_fee_charge_reconciliation/handler.js";
import { fraudCoverageGapAnalysisHandler } from "./src/tools/tl_fraud_coverage_gap_analysis/handler.js";
import { fraudEntityChargeEnrichmentHandler } from "./src/tools/tl_fraud_entity_charge_enrichment/handler.js";
import { invoiceDisputeAnalyzerHandler } from "./src/tools/tl_invoice_dispute_analyzer/handler.js";
import { jurisdictionComplianceAssessmentHandler } from "./src/tools/tl_jurisdiction_compliance_assessment/handler.js";
import { kycAppealInvestigationHandler } from "./src/tools/tl_kyc_appeal_investigation/handler.js";
import { kycSessionTriageHandler } from "./src/tools/tl_kyc_session_triage/handler.js";
import { opsChargeRefundResolverHandler } from "./src/tools/tl_ops_charge_refund_resolver/handler.js";
import { overdueInvoiceTriageHandler } from "./src/tools/tl_overdue_invoice_triage/handler.js";
import { payment3dsDiagnosisHandler } from "./src/tools/tl_payment_3ds_diagnosis/handler.js";
import { paymentCardAttributionHandler } from "./src/tools/tl_payment_card_attribution/handler.js";
import { paymentDeclineTriageHandler } from "./src/tools/tl_payment_decline_triage/handler.js";
import { paymentFailureTriageHandler } from "./src/tools/tl_payment_failure_triage/handler.js";
import { paymentLinkRevenueAttributionHandler } from "./src/tools/tl_payment_link_revenue_attribution/handler.js";
import { paymentLinkSetupCheckerHandler } from "./src/tools/tl_payment_link_setup_checker/handler.js";
import { paymentRecordInspectorHandler } from "./src/tools/tl_payment_record_inspector/handler.js";
import { periodRevenueExportHandler } from "./src/tools/tl_period_revenue_export/handler.js";
import { planConfigVerifierHandler } from "./src/tools/tl_plan_config_verifier/handler.js";
import { priceMigrationVerifierHandler } from "./src/tools/tl_price_migration_verifier/handler.js";
import { promotionCodeVerifierHandler } from "./src/tools/tl_promotion_code_verifier/handler.js";
import { quarterlyTaxReconciliationHandler } from "./src/tools/tl_quarterly_tax_reconciliation/handler.js";
import { quoteAcceptanceVerifierHandler } from "./src/tools/tl_quote_acceptance_verifier/handler.js";
import { regulatoryAuditEvidencePackageHandler } from "./src/tools/tl_regulatory_audit_evidence_package/handler.js";
import { sepaFlowValidatorHandler } from "./src/tools/tl_sepa_flow_validator/handler.js";
import { shippingRateDependencyAuditHandler } from "./src/tools/tl_shipping_rate_dependency_audit/handler.js";
import { sigmaQueryAnalysisHandler } from "./src/tools/tl_sigma_query_analysis/handler.js";
import { subscriptionPauseVerifierHandler } from "./src/tools/tl_subscription_pause_verifier/handler.js";
import { taxDisputeAuditHandler } from "./src/tools/tl_tax_dispute_audit/handler.js";
import { taxRateReadinessCheckHandler } from "./src/tools/tl_tax_rate_readiness_check/handler.js";
import { terminalEodReconciliationHandler } from "./src/tools/tl_terminal_eod_reconciliation/handler.js";
import { terminalFleetAuditHandler } from "./src/tools/tl_terminal_fleet_audit/handler.js";
import { terminalReaderStatusHandler } from "./src/tools/tl_terminal_reader_status/handler.js";
import { transactionDisputeEvidenceChainHandler } from "./src/tools/tl_transaction_dispute_evidence_chain/handler.js";
import { transferReversalContextHandler } from "./src/tools/tl_transfer_reversal_context/handler.js";
import { treasuryOutboundFailureAnalysisHandler } from "./src/tools/tl_treasury_outbound_failure_analysis/handler.js";
import { treasuryProvisioningCheckHandler } from "./src/tools/tl_treasury_provisioning_check/handler.js";
import { webhookHealthInvestigationHandler } from "./src/tools/tl_webhook_health_investigation/handler.js";

// Register all tools
registerTool("tl_account_capability_audit", accountCapabilityAuditHandler);
registerTool("tl_account_capability_inspector", accountCapabilityInspectorHandler);
registerTool("tl_authorization_pattern_analysis", authorizationPatternAnalysisHandler);
registerTool("tl_balance_fund_flow_reconciliation", balanceFundFlowReconciliationHandler);
registerTool("tl_cancellation_spike_analysis", cancellationSpikeAnalysisHandler);
registerTool("tl_card_cancellation_verifier", cardCancellationVerifierHandler);
registerTool("tl_card_provisioning_audit", cardProvisioningAuditHandler);
registerTool("tl_checkout_session_analyzer", checkoutSessionAnalyzerHandler);
registerTool("tl_customer_profile_verifier", customerProfileVerifierHandler);
registerTool("tl_daily_revenue_reconciliation", dailyRevenueReconciliationHandler);
registerTool("tl_dispute_portfolio_review", disputePortfolioReviewHandler);
registerTool("tl_entitlement_rollout_verifier", entitlementRolloutVerifierHandler);
registerTool("tl_failed_payment_recovery", failedPaymentRecoveryHandler);
registerTool("tl_fee_charge_reconciliation", feeChargeReconciliationHandler);
registerTool("tl_fraud_coverage_gap_analysis", fraudCoverageGapAnalysisHandler);
registerTool("tl_fraud_entity_charge_enrichment", fraudEntityChargeEnrichmentHandler);
registerTool("tl_invoice_dispute_analyzer", invoiceDisputeAnalyzerHandler);
registerTool("tl_jurisdiction_compliance_assessment", jurisdictionComplianceAssessmentHandler);
registerTool("tl_kyc_appeal_investigation", kycAppealInvestigationHandler);
registerTool("tl_kyc_session_triage", kycSessionTriageHandler);
registerTool("tl_ops_charge_refund_resolver", opsChargeRefundResolverHandler);
registerTool("tl_overdue_invoice_triage", overdueInvoiceTriageHandler);
registerTool("tl_payment_3ds_diagnosis", payment3dsDiagnosisHandler);
registerTool("tl_payment_card_attribution", paymentCardAttributionHandler);
registerTool("tl_payment_decline_triage", paymentDeclineTriageHandler);
registerTool("tl_payment_failure_triage", paymentFailureTriageHandler);
registerTool("tl_payment_link_revenue_attribution", paymentLinkRevenueAttributionHandler);
registerTool("tl_payment_link_setup_checker", paymentLinkSetupCheckerHandler);
registerTool("tl_payment_record_inspector", paymentRecordInspectorHandler);
registerTool("tl_period_revenue_export", periodRevenueExportHandler);
registerTool("tl_plan_config_verifier", planConfigVerifierHandler);
registerTool("tl_price_migration_verifier", priceMigrationVerifierHandler);
registerTool("tl_promotion_code_verifier", promotionCodeVerifierHandler);
registerTool("tl_quarterly_tax_reconciliation", quarterlyTaxReconciliationHandler);
registerTool("tl_quote_acceptance_verifier", quoteAcceptanceVerifierHandler);
registerTool("tl_regulatory_audit_evidence_package", regulatoryAuditEvidencePackageHandler);
registerTool("tl_sepa_flow_validator", sepaFlowValidatorHandler);
registerTool("tl_shipping_rate_dependency_audit", shippingRateDependencyAuditHandler);
registerTool("tl_sigma_query_analysis", sigmaQueryAnalysisHandler);
registerTool("tl_subscription_pause_verifier", subscriptionPauseVerifierHandler);
registerTool("tl_tax_dispute_audit", taxDisputeAuditHandler);
registerTool("tl_tax_rate_readiness_check", taxRateReadinessCheckHandler);
registerTool("tl_terminal_eod_reconciliation", terminalEodReconciliationHandler);
registerTool("tl_terminal_fleet_audit", terminalFleetAuditHandler);
registerTool("tl_terminal_reader_status", terminalReaderStatusHandler);
registerTool("tl_transaction_dispute_evidence_chain", transactionDisputeEvidenceChainHandler);
registerTool("tl_transfer_reversal_context", transferReversalContextHandler);
registerTool("tl_treasury_outbound_failure_analysis", treasuryOutboundFailureAnalysisHandler);
registerTool("tl_treasury_provisioning_check", treasuryProvisioningCheckHandler);
registerTool("tl_webhook_health_investigation", webhookHealthInvestigationHandler);

// stdio MCP transport: read JSON-RPC from stdin, write to stdout
const rl = readline.createInterface({ input: process.stdin });

const env: Record<string, unknown> = {
  STRIPE_API_KEY: process.env["STRIPE_API_KEY"] ?? "",
};

rl.on("line", async (line) => {
  if (!line.trim()) return;

  try {
    // Create a fake Request from the JSON-RPC line
    const request = new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: line,
    });

    const response = await handleRequest(request, env);
    const body = await response.text();

    process.stdout.write(body + "\n");
  } catch (err) {
    const error = err as Error;
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32603, message: error.message },
      }) + "\n",
    );
  }
});

process.stderr.write(`Stripe MCP Server running (50 tools, stdio)\n`);
