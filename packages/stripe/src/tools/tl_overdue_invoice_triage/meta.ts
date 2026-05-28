// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_overdue_invoice_triage" as const,
  description: `Reviews the AR aging portfolio by fetching open past-due invoices from Stripe and enriching each with subscription health and customer data, producing a categorization matrix across three action buckets (Escalate, Retry, Write-Off Candidate) based on dunning position, subscription status, and invoice value.`,
};
