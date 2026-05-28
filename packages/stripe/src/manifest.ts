// Manifest of all 50 Stripe ToolModules.
// Each tool's index.ts exports 'tool: ToolModule'.

import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "./adapter/client.js";

import { tool as t_account_capability_audit } from "./tools/tl_account_capability_audit/index.js";
import { tool as t_account_capability_inspector } from "./tools/tl_account_capability_inspector/index.js";
import { tool as t_authorization_pattern_analysis } from "./tools/tl_authorization_pattern_analysis/index.js";
import { tool as t_balance_fund_flow_reconciliation } from "./tools/tl_balance_fund_flow_reconciliation/index.js";
import { tool as t_cancellation_spike_analysis } from "./tools/tl_cancellation_spike_analysis/index.js";
import { tool as t_card_cancellation_verifier } from "./tools/tl_card_cancellation_verifier/index.js";
import { tool as t_card_provisioning_audit } from "./tools/tl_card_provisioning_audit/index.js";
import { tool as t_checkout_session_analyzer } from "./tools/tl_checkout_session_analyzer/index.js";
import { tool as t_customer_profile_verifier } from "./tools/tl_customer_profile_verifier/index.js";
import { tool as t_daily_revenue_reconciliation } from "./tools/tl_daily_revenue_reconciliation/index.js";
import { tool as t_dispute_portfolio_review } from "./tools/tl_dispute_portfolio_review/index.js";
import { tool as t_entitlement_rollout_verifier } from "./tools/tl_entitlement_rollout_verifier/index.js";
import { tool as t_failed_payment_recovery } from "./tools/tl_failed_payment_recovery/index.js";
import { tool as t_fee_charge_reconciliation } from "./tools/tl_fee_charge_reconciliation/index.js";
import { tool as t_fraud_coverage_gap_analysis } from "./tools/tl_fraud_coverage_gap_analysis/index.js";
import { tool as t_fraud_entity_charge_enrichment } from "./tools/tl_fraud_entity_charge_enrichment/index.js";
import { tool as t_invoice_dispute_analyzer } from "./tools/tl_invoice_dispute_analyzer/index.js";
import { tool as t_jurisdiction_compliance_assessment } from "./tools/tl_jurisdiction_compliance_assessment/index.js";
import { tool as t_kyc_appeal_investigation } from "./tools/tl_kyc_appeal_investigation/index.js";
import { tool as t_kyc_session_triage } from "./tools/tl_kyc_session_triage/index.js";
import { tool as t_ops_charge_refund_resolver } from "./tools/tl_ops_charge_refund_resolver/index.js";
import { tool as t_overdue_invoice_triage } from "./tools/tl_overdue_invoice_triage/index.js";
import { tool as t_payment_3ds_diagnosis } from "./tools/tl_payment_3ds_diagnosis/index.js";
import { tool as t_payment_card_attribution } from "./tools/tl_payment_card_attribution/index.js";
import { tool as t_payment_decline_triage } from "./tools/tl_payment_decline_triage/index.js";
import { tool as t_payment_failure_triage } from "./tools/tl_payment_failure_triage/index.js";
import { tool as t_payment_link_revenue_attribution } from "./tools/tl_payment_link_revenue_attribution/index.js";
import { tool as t_payment_link_setup_checker } from "./tools/tl_payment_link_setup_checker/index.js";
import { tool as t_payment_record_inspector } from "./tools/tl_payment_record_inspector/index.js";
import { tool as t_period_revenue_export } from "./tools/tl_period_revenue_export/index.js";
import { tool as t_plan_config_verifier } from "./tools/tl_plan_config_verifier/index.js";
import { tool as t_price_migration_verifier } from "./tools/tl_price_migration_verifier/index.js";
import { tool as t_promotion_code_verifier } from "./tools/tl_promotion_code_verifier/index.js";
import { tool as t_quarterly_tax_reconciliation } from "./tools/tl_quarterly_tax_reconciliation/index.js";
import { tool as t_quote_acceptance_verifier } from "./tools/tl_quote_acceptance_verifier/index.js";
import { tool as t_regulatory_audit_evidence_package } from "./tools/tl_regulatory_audit_evidence_package/index.js";
import { tool as t_sepa_flow_validator } from "./tools/tl_sepa_flow_validator/index.js";
import { tool as t_shipping_rate_dependency_audit } from "./tools/tl_shipping_rate_dependency_audit/index.js";
import { tool as t_sigma_query_analysis } from "./tools/tl_sigma_query_analysis/index.js";
import { tool as t_subscription_pause_verifier } from "./tools/tl_subscription_pause_verifier/index.js";
import { tool as t_tax_dispute_audit } from "./tools/tl_tax_dispute_audit/index.js";
import { tool as t_tax_rate_readiness_check } from "./tools/tl_tax_rate_readiness_check/index.js";
import { tool as t_terminal_eod_reconciliation } from "./tools/tl_terminal_eod_reconciliation/index.js";
import { tool as t_terminal_fleet_audit } from "./tools/tl_terminal_fleet_audit/index.js";
import { tool as t_terminal_reader_status } from "./tools/tl_terminal_reader_status/index.js";
import { tool as t_transaction_dispute_evidence_chain } from "./tools/tl_transaction_dispute_evidence_chain/index.js";
import { tool as t_transfer_reversal_context } from "./tools/tl_transfer_reversal_context/index.js";
import { tool as t_treasury_outbound_failure_analysis } from "./tools/tl_treasury_outbound_failure_analysis/index.js";
import { tool as t_treasury_provisioning_check } from "./tools/tl_treasury_provisioning_check/index.js";
import { tool as t_webhook_health_investigation } from "./tools/tl_webhook_health_investigation/index.js";

export const tools: ToolModule<unknown, StripeClient>[] = [
  t_account_capability_audit,
  t_account_capability_inspector,
  t_authorization_pattern_analysis,
  t_balance_fund_flow_reconciliation,
  t_cancellation_spike_analysis,
  t_card_cancellation_verifier,
  t_card_provisioning_audit,
  t_checkout_session_analyzer,
  t_customer_profile_verifier,
  t_daily_revenue_reconciliation,
  t_dispute_portfolio_review,
  t_entitlement_rollout_verifier,
  t_failed_payment_recovery,
  t_fee_charge_reconciliation,
  t_fraud_coverage_gap_analysis,
  t_fraud_entity_charge_enrichment,
  t_invoice_dispute_analyzer,
  t_jurisdiction_compliance_assessment,
  t_kyc_appeal_investigation,
  t_kyc_session_triage,
  t_ops_charge_refund_resolver,
  t_overdue_invoice_triage,
  t_payment_3ds_diagnosis,
  t_payment_card_attribution,
  t_payment_decline_triage,
  t_payment_failure_triage,
  t_payment_link_revenue_attribution,
  t_payment_link_setup_checker,
  t_payment_record_inspector,
  t_period_revenue_export,
  t_plan_config_verifier,
  t_price_migration_verifier,
  t_promotion_code_verifier,
  t_quarterly_tax_reconciliation,
  t_quote_acceptance_verifier,
  t_regulatory_audit_evidence_package,
  t_sepa_flow_validator,
  t_shipping_rate_dependency_audit,
  t_sigma_query_analysis,
  t_subscription_pause_verifier,
  t_tax_dispute_audit,
  t_tax_rate_readiness_check,
  t_terminal_eod_reconciliation,
  t_terminal_fleet_audit,
  t_terminal_reader_status,
  t_transaction_dispute_evidence_chain,
  t_transfer_reversal_context,
  t_treasury_outbound_failure_analysis,
  t_treasury_provisioning_check,
  t_webhook_health_investigation,
];

export const toolByName: Record<string, ToolModule<unknown, StripeClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t])
);
