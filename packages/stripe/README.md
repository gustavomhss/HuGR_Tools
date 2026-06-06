# @hugr/stripe

Stripe MCP toolkit — 50 tools covering payments, subscriptions, billing, disputes, payouts.

## Tools provided (50)

| Tool | Description | Tier |
|---|---|---|
| `stripe_account_capability_audit` | Quarterly compliance audit scanning all connected accounts for inactive, pe... | free |
| `stripe_account_capability_inspector` | Inspect a Stripe connected account's capabilities and verification requirem... | free |
| `stripe_authorization_pattern_analysis` | Analyzes Stripe Issuing authorization patterns with two adaptive modes: spe... | free |
| `stripe_balance_fund_flow_reconciliation` | Reconcile balance discrepancies by correlating balance transactions, transf... | free |
| `stripe_cancellation_spike_analysis` | Investigates mass subscription cancellation spikes by listing recently canc... | free |
| `stripe_card_cancellation_verifier` | Audits terminated employee card cancellation by verifying card status acros... | free |
| `stripe_card_provisioning_audit` | Verifies the complete state of a batch card provisioning workflow by checki... | free |
| `stripe_checkout_session_analyzer` | ADAPTIVE dual-mode checkout session analysis. Spike investigation mode (bil... | free |
| `stripe_customer_profile_verifier` | Looks up a Stripe customer by email address and returns exact profile field... | free |
| `stripe_daily_revenue_reconciliation` | Aggregates Stripe charges, refunds, and off-Stripe payment records for a sp... | free |
| `stripe_dispute_portfolio_review` | Monthly dispute portfolio review for dispute_resolution_specialist. Retriev... | free |
| `stripe_entitlement_rollout_verifier` | Verify customer-level entitlement propagation after a product plan launch. ... | free |
| `stripe_failed_payment_recovery` | Assembles complete enterprise payment recovery context for a failed invoice... | free |
| `stripe_fee_charge_reconciliation` | Reconciles ApplicationFee records against Charges for a date range, surface... | free |
| `stripe_fraud_coverage_gap_analysis` | Analyze Stripe charges, Radar Early Fraud Warnings, and disputes to compute... | free |
| `stripe_fraud_entity_charge_enrichment` | Real-time fraud signal enrichment correlating Disputes, Radar early fraud w... | free |
| `stripe_invoice_dispute_analyzer` | Investigates a customer invoice dispute by fetching the disputed invoice, l... | free |
| `stripe_jurisdiction_compliance_assessment` | Assesses tax compliance readiness for entering a new jurisdiction. Evaluate... | free |
| `stripe_kyc_appeal_investigation` | Assembles a regulatory-grade KYC appeal investigation package for a failed ... | free |
| `stripe_kyc_session_triage` | Real-time KYC verification session triage for compliance review. Retrieves ... | free |
| `stripe_ops_charge_refund_resolver` | Resolves payments_ops_specialist support cases for customer duplicate charg... | free |
| `stripe_overdue_invoice_triage` | Reviews the AR aging portfolio by fetching open past-due invoices from Stri... | free |
| `stripe_payment_3ds_diagnosis` | Diagnoses PaymentIntents stuck in requires_action status by inspecting next... | free |
| `stripe_payment_card_attribution` | Reconstructs a definitive timeline verdict on which card was charged relati... | free |
| `stripe_payment_decline_triage` | Traces Customer → CheckoutSession → PaymentIntent to extract last_payment_e... | free |
| `stripe_payment_failure_triage` | Correlates recent charge failures, stuck PaymentIntents, and PaymentMethod ... | free |
| `stripe_payment_link_revenue_attribution` | Splits checkout revenue into PaymentLink-originated vs direct checkout sess... | free |
| `stripe_payment_link_setup_checker` | Pre-launch validation for a payment link: surfaces active shipping rate IDs... | free |
| `stripe_payment_record_inspector` | Lists payment attempt records for a specified date range to establish a PSP... | free |
| `stripe_period_revenue_export` | Exports period billing data (invoices and credit notes) for finance AR work... | free |
| `stripe_plan_config_verifier` | Verifies catalog-level plan configuration readiness before a new plan launc... | free |
| `stripe_price_migration_verifier` | Verifies that a cohort of subscriptions successfully migrated from an old p... | free |
| `stripe_promotion_code_verifier` | Validates promotional campaign readiness by verifying coupon configuration,... | free |
| `stripe_quarterly_tax_reconciliation` | Reconcile quarterly VAT and tax transactions against invoice tax totals wit... | free |
| `stripe_quote_acceptance_verifier` | Verifies enterprise quote readiness for acceptance by checking quote terms,... | free |
| `stripe_regulatory_audit_evidence_package` | Compile a 6-component regulatory-grade evidence package for a tax authority... | free |
| `stripe_sepa_flow_validator` | Validates the SEPA mandate collection API sequence for a customer by inspec... | free |
| `stripe_shipping_rate_dependency_audit` | Audits which PaymentLinks depend on each ShippingRate by performing a full ... | free |
| `stripe_sigma_query_analysis` | Surfaces Sigma scheduled query run templates, report type schema columns, a... | free |
| `stripe_subscription_pause_verifier` | Verifies subscription pause status on a live billing support call. Captures... | free |
| `stripe_tax_dispute_audit` | Assembles a complete B2B tax dispute resolution package for a specific invo... | free |
| `stripe_tax_rate_readiness_check` | Assembles a regulatory rate change configuration brief for a target jurisdi... | free |
| `stripe_terminal_eod_reconciliation` | Reconciles Terminal readers, PaymentIntents, and Charges for end-of-day set... | free |
| `stripe_terminal_fleet_audit` | Audits Terminal readers at a location for configuration compliance by listi... | free |
| `stripe_terminal_reader_status` | Identifies offline terminal readers during peak hours by retrieving detaile... | free |
| `stripe_transaction_dispute_evidence_chain` | Assembles the cross-entity evidence chain for an Issuing transaction disput... | free |
| `stripe_transfer_reversal_context` | Assembles a point-in-time pre-reversal decision package for a Connect trans... | free |
| `stripe_treasury_outbound_failure_analysis` | Analyzes failed Treasury OutboundPayments for a given FinancialAccount. Lis... | free |
| `stripe_treasury_provisioning_check` | Validates all 5 Treasury FinancialAccount provisioning prerequisites for a ... | free |
| `stripe_webhook_health_investigation` | ADAPTIVE tool for webhook delivery failure investigation. Audits registered... | free |

> Descriptions are truncated for readability. Consume `packages/stripe/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-stripe": {
      "url": "https://hugr-stripe.<cf-account>.workers.dev",
      "headers": { "Authorization": "Bearer <your-hugr-token>" }
    }
  }
}
```

## Configuration

**Credential model: BYOK (bring-your-own-key).** Stripe credentials are **not** worker
env vars — each caller sends their own credentials in per-request HTTP headers, and the worker
**fails closed** (`"Missing Stripe credentials"`) when a required header (`STRIPE-API-KEY`) is
absent. Nothing is stored on the worker.

| Header | How supplied | Required? | Purpose |
|---|---|---|---|
| `STRIPE-API-KEY` | per-request HTTP header (BYOK) | yes | Stripe secret or restricted key. Stripe dashboard → Developers → API keys. |
| `HUGR_DEV_MODE` | worker env | no | Set to `"true"` to bypass HuGR auth for local development only. |

## Premium tools

All tools in this package are available to free-tier callers.

## Development

- `pnpm test` — run unit tests
- `pnpm typecheck` — TypeScript type check
- `pnpm dev` — `wrangler dev` local server

## Reference

- Credential model: [`docs/secrets/CREDENTIALS.md`](../../docs/secrets/CREDENTIALS.md)
- Architecture: [`docs/architecture/ADR-001-modular-monolith.md`](../../docs/architecture/ADR-001-modular-monolith.md)
- Kernel spec: [`docs/architecture/KERNEL_SPEC.md`](../../docs/architecture/KERNEL_SPEC.md)
- Deployment: [`docs/DEPLOYMENT.md`](../../docs/DEPLOYMENT.md)
