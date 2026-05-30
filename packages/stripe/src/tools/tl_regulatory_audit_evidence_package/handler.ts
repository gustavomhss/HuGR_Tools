import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { RegulatoryAuditEvidencePackageInput } from "./schema.js";
import type { RegulatoryAuditEvidencePackageParams } from "./types.js";
import type {
  TaxRegistration,
  TaxRegistrationDetail,
  TaxRate,
  TaxRateDetail,
  Customer,
  TaxId,
  CustomerVatId,
  ListResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString, isFeatureNotActivatedError, featureNotActivatedResult } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchRegistrations(
  ctx: ToolContext<StripeClient>,
  params: { registration_status: string },
): Promise<ListResponse<TaxRegistration>> {
  const queryParams: Record<string, string> = {
    status: params.registration_status,
  };
  return ctx.provider.get<ListResponse<TaxRegistration>>("/v1/tax/registrations", queryParams);
}

async function fetchRegistrationDetail(
  ctx: ToolContext<StripeClient>,
  id: string,
): Promise<TaxRegistrationDetail | null> {
  try {
    return await ctx.provider.get<TaxRegistrationDetail>(`/v1/tax/registrations/${id}`, {});
  } catch {
    return null;
  }
}

async function fetchTaxRates(
  ctx: ToolContext<StripeClient>,
): Promise<ListResponse<TaxRate>> {
  return ctx.provider.get<ListResponse<TaxRate>>("/v1/tax_rates", { limit: "100" });
}

async function fetchTaxRateDetail(
  ctx: ToolContext<StripeClient>,
  rateId: string,
): Promise<TaxRateDetail | null> {
  try {
    return await ctx.provider.get<TaxRateDetail>(`/v1/tax_rates/${rateId}`, {});
  } catch {
    return null;
  }
}

async function fetchCustomers(
  ctx: ToolContext<StripeClient>,
  params: { customer_limit: number },
): Promise<ListResponse<Customer>> {
  return ctx.provider.get<ListResponse<Customer>>("/v1/customers", {
    limit: String(params.customer_limit),
  });
}

async function fetchTaxIds(
  ctx: ToolContext<StripeClient>,
): Promise<ListResponse<TaxId>> {
  try {
    return await ctx.provider.get<ListResponse<TaxId>>("/v1/tax_ids", { limit: "100" });
  } catch {
    return { data: [], has_more: false };
  }
}

// ─── Compute / Derive helpers ─────────────────────────────────────

function deriveTimestamp(dateStr: string): number {
  return Math.floor(new Date(dateStr).getTime() / 1000);
}

function formatEpoch(ts: number | null): string {
  if (ts === null || ts === undefined) return "—";
  return new Date(ts * 1000).toISOString().split("T")[0] ?? "—";
}

function buildCustomerVatIds(
  taxIds: TaxId[],
  jurisdictionCustomers: Customer[],
): CustomerVatId[] {
  const customerMap = new Map(jurisdictionCustomers.map((c) => [c.id, c]));
  return taxIds
    .filter((t) => customerMap.has(t.customer))
    .map((t) => {
      const cust = customerMap.get(t.customer)!;
      return {
        customer_id: cust.id,
        customer_email: cust.email ?? "",
        vat_id_type: t.type,
        vat_id_value: t.value,
        verification_status: t.verification?.status ?? "unknown",
      };
    });
}

function buildKvSection(title: string, pairs: Record<string, string>): string {
  const lines = Object.entries(pairs).map(([k, v]) => `${k}: ${v}`);
  return `## ${title}\n${lines.join("\n")}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const regulatoryAuditEvidencePackageHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "jurisdiction");
  validateRequiredString(p, "period_start");
  const params = rawParams as unknown as RegulatoryAuditEvidencePackageParams;

  // ── Step 1: Fetch data ──────────────────────────────────────
  const [r1, r3, r5, r6] = await Promise.allSettled([
    fetchRegistrations(ctx, { registration_status: params.registration_status ?? "active" }),
    fetchTaxRates(ctx),
    fetchCustomers(ctx, { customer_limit: params.customer_limit ?? 100 }),
    fetchTaxIds(ctx),
  ]);

  const degraded: string[] = [];

  if (r1.status === "rejected") {
    const activationMsg = isFeatureNotActivatedError(r1.reason);
    if (activationMsg) return featureNotActivatedResult("Regulatory Audit Evidence Package", activationMsg);
    throw noDataError("Tax", "tax registrations");
  }
  if (r3.status === "rejected") throw noDataError("Tax", "tax rates");
  if (r5.status === "rejected") throw noDataError("Customer", "customer list");

  const registrationsResp = r1.value;
  const taxRatesResp = r3.value;
  const customersResp = r5.value;
  const taxIdsResp = r6.status === "fulfilled" ? r6.value : { data: [], has_more: false };
  if (r6.status === "rejected") degraded.push("TaxIds");

  // ── Step 2: Transform ───────────────────────────────────────
  // t1: filter registrations by jurisdiction, sort by active_from DESC
  const jurisdictionRegistrations = registrationsResp.data
    .filter((r) => r.country === params.jurisdiction)
    .sort((a, b) => b.active_from - a.active_from);

  // c2: fetch registration detail for jurisdiction match (sequential — depends on c1)
  const matchedReg = registrationsResp.data.find((r) => r.country === params.jurisdiction);
  const registrationDetail: TaxRegistrationDetail | Record<string, never> =
    matchedReg ? (await fetchRegistrationDetail(ctx, matchedReg.id)) ?? {} : {};

  // t3: filter rates by jurisdiction + period
  const periodStart = deriveTimestamp(params.period_start);
  const periodEnd = deriveTimestamp(params.period_end);
  const periodRates = taxRatesResp.data
    .filter(
      (r) =>
        r.country === params.jurisdiction &&
        r.created >= periodStart &&
        r.created <= periodEnd,
    )
    .sort((a, b) => a.created - b.created);

  // c4: fetch rate detail for methodology sample (sequential — depends on c3)
  const sampleRateId =
    taxRatesResp.data.find((r) => r.country === params.jurisdiction)?.id ??
    taxRatesResp.data[0]?.id;
  const rateSampleRaw: TaxRateDetail | Record<string, never> = sampleRateId
    ? (await fetchTaxRateDetail(ctx, sampleRateId)) ?? {}
    : {};
  const rateMethodologySample = (params.include_rate_history ?? true) ? rateSampleRaw : {};

  // t5: filter customers by jurisdiction
  const jurisdictionCustomers = customersResp.data.filter(
    (c) => c.address?.country === params.jurisdiction,
  );

  // t6: join tax IDs with jurisdiction customers
  const customerVatIds = buildCustomerVatIds(taxIdsResp.data, jurisdictionCustomers);

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");

  const unverifiedVatCount = customerVatIds.filter(
    (v) => v.verification_status !== "verified",
  ).length;

  // Section 1: Evidence Package Summary (KV_PAIRS)
  const summaryKv = buildKvSection("Evidence Package Summary", {
    "Jurisdiction": params.jurisdiction,
    "Period Start": params.period_start,
    "Period End": params.period_end,
    "Registrations": String(jurisdictionRegistrations.length),
    "Tax Rates in Period": String(periodRates.length),
    "Customers in Scope": String(jurisdictionCustomers.length),
    "VAT IDs": String(customerVatIds.length),
    "Unverified VAT IDs": String(unverifiedVatCount),
  });

  // Section 2: Tax Registrations (TABLE)
  const regHeaders = ["ID", "Type", "Status", "Active From", "Expires At", "Liveness"];
  const regRows: Record<string, string>[] = jurisdictionRegistrations.map((r) => ({
    "ID": r.id,
    "Type": r.type,
    "Status": r.status,
    "Active From": formatEpoch(r.active_from),
    "Expires At": formatEpoch(r.expires_at),
    "Liveness": r.liveness,
  }));
  const regTable = `## Tax Registrations\n${formatCSV(regHeaders, regRows)}`;

  // Section 3: Registration Detail (KV_PAIRS)
  const rd = registrationDetail as Partial<TaxRegistrationDetail>;
  const regDetailKv = buildKvSection("Registration Detail", {
    "ID": rd.id ?? "—",
    "Country": rd.country ?? "—",
    "Type": rd.type ?? "—",
    "Status": rd.status ?? "—",
    "Active From": rd.active_from !== undefined ? formatEpoch(rd.active_from) : "—",
    "Expires At": rd.expires_at !== undefined ? formatEpoch(rd.expires_at) : "—",
    "Liveness": rd.liveness ?? "—",
  });

  // Section 4: Tax Rate History (TABLE)
  const rateHeaders = ["ID", "Display Name", "Rate %", "Type", "Inclusive", "Active", "Created"];
  const rateRows: Record<string, string>[] = (
    (params.include_rate_history ?? true) ? periodRates : []
  ).map((r) => ({
    "ID": r.id,
    "Display Name": r.display_name,
    "Rate %": String(r.percentage),
    "Type": r.tax_type,
    "Inclusive": String(r.inclusive),
    "Active": String(r.active),
    "Created": formatEpoch(r.created),
  }));
  const rateTable = `## Tax Rate History\n${formatCSV(rateHeaders, rateRows)}`;

  // Section 5: Rate Methodology Sample (KV_PAIRS)
  const rs = rateMethodologySample as Partial<TaxRateDetail>;
  const rateMethodKv = buildKvSection("Rate Methodology Sample", {
    "ID": rs.id ?? "—",
    "Display Name": rs.display_name ?? "—",
    "Description": rs.description ?? "—",
    "Percentage": rs.percentage !== undefined ? String(rs.percentage) : "—",
    "Inclusive": rs.inclusive !== undefined ? String(rs.inclusive) : "—",
    "Tax Type": rs.tax_type ?? "—",
    "Effective Percentage": rs.effective_percentage !== undefined ? String(rs.effective_percentage) : "—",
  });

  // Section 6: Customer VAT IDs (TABLE)
  const vatHeaders = ["Customer ID", "Email", "VAT ID Type", "VAT ID Value", "Verification Status"];
  const shownVat = customerVatIds.slice(0, maxResults);
  const vatRows: Record<string, string>[] = shownVat.map((v) => ({
    "Customer ID": v.customer_id,
    "Email": v.customer_email,
    "VAT ID Type": v.vat_id_type,
    "VAT ID Value": v.vat_id_value,
    "Verification Status": v.verification_status,
  }));
  const vatTable = `## Customer VAT IDs\n${formatCSV(vatHeaders, vatRows)}`;

  const contextLine = `Regulatory audit evidence for jurisdiction ${params.jurisdiction}, period ${params.period_start} to ${params.period_end} — ${jurisdictionRegistrations.length} registrations, ${periodRates.length} rates, ${jurisdictionCustomers.length} customers in scope, ${customerVatIds.length} VAT IDs`;

  const content = [contextLine, summaryKv, regTable, regDetailKv, rateTable, rateMethodKv, vatTable].join("\n\n");

  const total = customerVatIds.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownVat.length, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Tax registration statuses: active (currently registered), scheduled (future start date), expired (registration has ended)",
    "Tax rate types: vat, gst, hst, pst, rst, qst, igst, jct, sales_tax — map to the regulatory taxonomy required by the jurisdiction before submission",
    "VAT ID verification statuses: verified, unverified, unavailable, pending — most regulatory authorities accept only verified IDs in formal submissions",
    "Evidence package components: (1) Registrations, (2) Registration Detail, (3) Rate History, (4) Rate Methodology Sample, (5) Customer VAT IDs, (6) Summary — ensure all sections are complete before submission",
  ];

  if (jurisdictionRegistrations.length === 0) {
    hints.push(`No tax registrations found for ${params.jurisdiction} — verify the registration was completed before the audit period start date`);
  }
  if (unverifiedVatCount > 0) {
    hints.push(`${unverifiedVatCount} customer VAT IDs are not verified — regulatory authorities may reject unverified IDs; review before submission`);
  }
  if (customersResp.has_more) {
    hints.push(`Customer list was truncated at ${params.customer_limit ?? 100} records — increase customer_limit or paginate manually to ensure complete VAT ID disclosure in your submission`);
  }
  if (periodRates.length === 0) {
    hints.push(`No tax rates found for ${params.jurisdiction} within the audit period — rate history section will be empty; confirm rates were configured for this jurisdiction before the period start date`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void RegulatoryAuditEvidencePackageInput;
