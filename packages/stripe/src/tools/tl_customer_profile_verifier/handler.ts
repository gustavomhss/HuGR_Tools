import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { CustomerProfileVerifierInput } from "./schema.js";
import type {
  CustomerProfileVerifierParams,
  CustomerListItem,
  CustomerListResponse,
  CustomerRecord,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchCustomers(
  ctx: ToolContext<StripeClient>,
  params: { customer_email: string; limit: number },
): Promise<CustomerListResponse> {
  const queryParams: Record<string, string> = {
    email: params.customer_email,
    limit: String(params.limit ?? 5),
  };
  return ctx.provider.get<CustomerListResponse>("/v1/customers", queryParams);
}

async function fetchCustomer(
  ctx: ToolContext<StripeClient>,
  customerId: string,
): Promise<CustomerRecord> {
  return ctx.provider.get<CustomerRecord>(`/v1/customers/${customerId}`);
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeIdentity(r: CustomerRecord): Record<string, string> {
  return {
    "ID": r.id,
    "Email": r.email,
    "Name": r.name ?? "—",
    "Phone": r.phone ?? "—",
    "Description": r.description ?? "—",
    "Created": new Date(r.created * 1000).toISOString(),
  };
}

function computeBillingAddress(r: CustomerRecord): Record<string, string> {
  return {
    "Line1": r.address?.line1 ?? "—",
    "Line2": r.address?.line2 ?? "—",
    "City": r.address?.city ?? "—",
    "State": r.address?.state ?? "—",
    "PostalCode": r.address?.postal_code ?? "—",
    "Country": r.address?.country ?? "—",
  };
}

function computeShippingAddress(r: CustomerRecord): Record<string, string> {
  return {
    "Name": r.shipping?.name ?? "—",
    "Phone": r.shipping?.phone ?? "—",
    "Line1": r.shipping?.address?.line1 ?? "—",
    "Line2": r.shipping?.address?.line2 ?? "—",
    "City": r.shipping?.address?.city ?? "—",
    "State": r.shipping?.address?.state ?? "—",
    "PostalCode": r.shipping?.address?.postal_code ?? "—",
    "Country": r.shipping?.address?.country ?? "—",
  };
}

function computeAccountSettings(r: CustomerRecord): Record<string, string> {
  const formattedBalance = `${(r.balance / 100).toFixed(2)} ${(r.currency ?? "").toUpperCase()}`;
  return {
    "Currency": r.currency ?? "—",
    "Balance": formattedBalance,
    "DefaultSource": r.default_source ?? "—",
    "DefaultPaymentMethod": r.invoice_settings?.default_payment_method ?? "—",
    "TaxExempt": r.tax_exempt ?? "none",
    "Delinquent": r.delinquent ? "Yes" : "No",
    "LiveMode": r.livemode ? "Live" : "Test",
    "InvoicePrefix": r.invoice_prefix ?? "—",
  };
}

function formatKV(obj: Record<string, string>): string {
  return Object.entries(obj)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}

function buildHints(
  matchedCustomers: CustomerListItem[],
  customerRecord: CustomerRecord,
  params: CustomerProfileVerifierParams,
): string[] {
  const hints: string[] = [
    "balance field is in the smallest currency unit (e.g., cents for USD); divide by 100 to get display value.",
    "created field is a Unix timestamp in seconds since epoch.",
    "tax_exempt valid values: none | exempt | reverse.",
    "default_source references a legacy source or card object ID; invoice_settings.default_payment_method is the preferred modern payment method reference.",
  ];
  if (matchedCustomers.length > 1) {
    hints.push(
      `${matchedCustomers.length} customers share this email address — verify the correct record by ID before proceeding with correction.`,
    );
  }
  if (matchedCustomers.length === 0 && !params.customer_id) {
    hints.push(
      `No customers found matching email ${params.customer_email}. Verify the email is correct or supply customer_id directly.`,
    );
  }
  if (customerRecord.delinquent === true) {
    hints.push(
      "This customer is marked as delinquent. Outstanding invoices may require attention during the correction handoff.",
    );
  }
  if (customerRecord.balance !== 0) {
    const bal = `${(customerRecord.balance / 100).toFixed(2)} ${(customerRecord.currency ?? "").toUpperCase()}`;
    hints.push(`Customer has a non-zero credit balance (${bal}). Include in correction handoff context.`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const customerProfileVerifierHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "customer_email");
  const params = rawParams as unknown as CustomerProfileVerifierParams;

  // Step 1: Fetch data (sequential — c2 depends on c1)
  let matchedCustomers: CustomerListItem[] = [];
  let customerId: string;

  if (params.customer_id) {
    customerId = params.customer_id;
  } else {
    const listResponse = await fetchCustomers(ctx, params);
    matchedCustomers = listResponse.data.filter(
      (c) => c.email.toLowerCase() === params.customer_email.toLowerCase(),
    );
    if (matchedCustomers.length === 0) {
      throw noDataError("Customer", `email ${params.customer_email}`);
    }
    customerId = matchedCustomers[0]!.id;
  }

  const customerRecord = await fetchCustomer(ctx, customerId);

  // Step 2: Transform (t3)
  const identity = computeIdentity(customerRecord);
  const billingAddress = computeBillingAddress(customerRecord);
  const shippingAddress = computeShippingAddress(customerRecord);
  const accountSettings = computeAccountSettings(customerRecord);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const sections: string[] = [
    `## Customer Identity\n${formatKV(identity)}`,
    `## Billing Address\n${formatKV(billingAddress)}`,
    `## Shipping Address\n${formatKV(shippingAddress)}`,
    `## Account Settings\n${formatKV(accountSettings)}`,
  ];

  const matchHeaders = ["ID", "Email", "Name", "Created"];
  const shownMatches = matchedCustomers.slice(0, maxResults);
  const matchRows: Record<string, string>[] = shownMatches.map((c) => ({
    "ID": c.id,
    "Email": c.email,
    "Name": c.name ?? "—",
    "Created": new Date(c.created * 1000).toISOString(),
  }));

  if (matchedCustomers.length > 0) {
    sections.push(`## Email Lookup Matches\n${formatCSV(matchHeaders, matchRows)}`);
  }

  const contextLine = `Showing profile for customer ${customerId} matched via email ${params.customer_email}`;
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;

  const total = matchedCustomers.length > 0 ? matchedCustomers.length : 1;
  const shown = shownMatches.length > 0 ? shownMatches.length : 1;

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 4: Hints
  const hints = buildHints(matchedCustomers, customerRecord, params);

  return { content: trimmed, hints, pagination };
};

void CustomerProfileVerifierInput;
