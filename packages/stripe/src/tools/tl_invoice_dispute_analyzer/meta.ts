// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_invoice_dispute_analyzer" as const,
  description: `Investigates a customer invoice dispute by fetching the disputed invoice, listing all recent invoices for that customer to detect duplicates, retrieving the customer profile for context, and tracing any credit notes applied to the disputed invoice — producing a structured comparison with a duplicate verdict and credit coverage assessment.`,
};
