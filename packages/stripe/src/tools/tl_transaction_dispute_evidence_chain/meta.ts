// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_transaction_dispute_evidence_chain" as const,
  description: `Assembles the cross-entity evidence chain for an Issuing transaction dispute. Traces IssuingDispute → IssuingTransaction → IssuingAuthorization via foreign key traversal. ADAPTIVE: supports dispute-first entry (provide dispute_id) or transaction-first entry (provide transaction_id). Covers dispute evidence submission (dispute_resolution_specialist) and unrecognized transaction investigation (spend_reconciliation_analyst) workflows.`,
};
