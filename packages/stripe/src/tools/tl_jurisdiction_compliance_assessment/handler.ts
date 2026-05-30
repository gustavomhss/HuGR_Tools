import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { JurisdictionComplianceAssessmentInput } from "./schema.js";
import type {
  JurisdictionComplianceAssessmentParams,
  TaxRegistration,
  RegistrationsResponse,
  CountrySpec,
  TaxRatesResponse,
  TaxRate,
  CustomersResponse,
  CustomerRecord,
  TaxIdsResponse,
  TaxId,
  CustomerExposure,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString, isFeatureNotActivatedError, featureNotActivatedResult } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchTaxRegistrations(ctx: ToolContext<StripeClient>): Promise<RegistrationsResponse> {
  return ctx.provider.get<RegistrationsResponse>("/v1/tax/registrations", {});
}

async function fetchCountrySpec(ctx: ToolContext<StripeClient>, country: string): Promise<CountrySpec> {
  return ctx.provider.get<CountrySpec>(`/v1/country_specs/${country}`, {});
}

async function fetchTaxRates(ctx: ToolContext<StripeClient>): Promise<TaxRatesResponse> {
  return ctx.provider.get<TaxRatesResponse>("/v1/tax_rates", { limit: "100" });
}

async function fetchCustomers(
  ctx: ToolContext<StripeClient>,
  params: { country: string; customer_limit: number },
): Promise<CustomersResponse> {
  return ctx.provider.get<CustomersResponse>("/v1/customers/search", {
    query: `address["country"]:"${params.country}"`,
    limit: String(params.customer_limit),
  });
}

async function fetchTaxIds(ctx: ToolContext<StripeClient>): Promise<TaxIdsResponse> {
  return ctx.provider.get<TaxIdsResponse>("/v1/tax_ids", { limit: "100" });
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeRegistrationStatus(registrations: TaxRegistration[]): string {
  if (registrations.some((r) => r.status === "active")) return "ACTIVE";
  if (registrations.some((r) => r.status === "scheduled")) return "SCHEDULED";
  if (registrations.length > 0) return registrations[0]!.status.toUpperCase();
  return "NOT_REGISTERED";
}

function computeCustomerExposure(
  data: CustomerRecord[],
  totalCount: number | null,
): CustomerExposure {
  const uniqueCities = [
    ...new Set(
      data
        .map((c) => c.address?.city)
        .filter((city): city is string => Boolean(city)),
    ),
  ];
  const taxExemptCount = data.filter((c) => c.tax_exempt === "exempt").length;
  return { totalCount, uniqueCities, taxExemptCount };
}

function computeReadinessFlags(
  registrationStatus: string,
  activeRateCount: number,
  exposure: CustomerExposure,
  vatIds: TaxId[],
): string[] {
  const flags: string[] = [];
  if (registrationStatus !== "ACTIVE") flags.push("NO_ACTIVE_REGISTRATION");
  if (activeRateCount === 0) flags.push("NO_TAX_RATES_CONFIGURED");
  if (
    exposure.totalCount !== null &&
    exposure.totalCount > 0 &&
    registrationStatus !== "ACTIVE"
  ) {
    flags.push("CUSTOMER_EXPOSURE_WITHOUT_REGISTRATION");
  }
  if (vatIds.length === 0) flags.push("NO_VAT_ID_ON_FILE");
  return flags;
}

function formatTimestamp(unix: number | null | undefined): string {
  if (!unix) return "—";
  return new Date(unix * 1000).toISOString().split("T")[0] ?? "—";
}

// ─── Output builders ─────────────────────────────────────────────

function buildRegistrationStatus(
  country: string,
  registrationStatus: string,
  registrations: TaxRegistration[],
): string {
  const lines = [
    `Country: ${country}`,
    `Registration Status: ${registrationStatus}`,
    `Registrations Found: ${registrations.length}`,
  ];
  if (registrations.length > 0) {
    lines.push(`Active From: ${formatTimestamp(registrations[0]!.active_from)}`);
  }
  return `## Registration Status\n${lines.join("\n")}`;
}

function buildCountryRequirements(spec: CountrySpec): string {
  const indFields = spec.verification_fields?.individual?.minimum ?? [];
  const compFields = spec.verification_fields?.company?.minimum ?? [];
  const lines = [
    `Default Currency: ${spec.default_currency}`,
    `Supported Payment Methods: ${(spec.supported_payment_methods ?? []).join(", ") || "—"}`,
    `Supported Payment Currencies: ${(spec.supported_payment_currencies ?? []).join(", ") || "—"}`,
    `Verification Fields (Individual): ${indFields.join(", ") || "—"}`,
    `Verification Fields (Company): ${compFields.join(", ") || "—"}`,
  ];
  return `## Country Requirements\n${lines.join("\n")}`;
}

function buildTaxRatesTable(rates: TaxRate[]): string {
  if (rates.length === 0) {
    return "## Configured Tax Rates\n(no rates configured for this jurisdiction)";
  }
  const headers = ["Rate Name", "Percentage", "Type", "Inclusive", "Active"];
  const rows: Record<string, string>[] = rates.map((r) => ({
    "Rate Name": r.display_name,
    "Percentage": String(r.percentage),
    "Type": r.tax_type ?? "—",
    "Inclusive": r.inclusive ? "yes" : "no",
    "Active": r.active ? "yes" : "no",
  }));
  return `## Configured Tax Rates\n${formatCSV(headers, rows)}`;
}

function buildCustomerExposure(exposure: CustomerExposure): string {
  const lines = [
    `Total Count: ${exposure.totalCount === null ? "unavailable" : exposure.totalCount}`,
    `Unique Cities: ${exposure.uniqueCities.join(", ") || "—"}`,
    `Tax Exempt Count: ${exposure.taxExemptCount}`,
  ];
  return `## Customer Exposure\n${lines.join("\n")}`;
}

function buildVatIdsTable(vatIds: TaxId[]): string {
  if (vatIds.length === 0) {
    return "## VAT IDs on File\n(no VAT IDs on file for this jurisdiction)";
  }
  const headers = ["Type", "Value", "Status", "Created"];
  const rows: Record<string, string>[] = vatIds.map((v) => ({
    "Type": v.type,
    "Value": v.value,
    "Status": v.status,
    "Created": formatTimestamp(v.created),
  }));
  return `## VAT IDs on File\n${formatCSV(headers, rows)}`;
}

function buildReadinessFlags(flags: string[]): string {
  if (flags.length === 0) return "## Readiness Flags\n(none — jurisdiction appears ready)";
  return `## Readiness Flags\n${flags.map((f) => `- ${f}`).join("\n")}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const jurisdictionComplianceAssessmentHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "country");
  const params = rawParams as unknown as JurisdictionComplianceAssessmentParams;
  const countryUpper = params.country.toUpperCase();

  // ── Step 1: Fetch data ──────────────────────────────────────
  const [r1, r2, r3, r4, r5] = await Promise.allSettled([
    fetchTaxRegistrations(ctx),
    fetchCountrySpec(ctx, countryUpper),
    fetchTaxRates(ctx),
    fetchCustomers(ctx, { country: countryUpper, customer_limit: params.customer_limit ?? 100 }),
    fetchTaxIds(ctx),
  ]);

  if (r1.status === "rejected") {
    const activationMsg = isFeatureNotActivatedError(r1.reason);
    if (activationMsg) return featureNotActivatedResult("Jurisdiction Compliance Assessment", activationMsg);
    throw noDataError("Tax", "registration retrieval");
  }
  if (r2.status === "rejected") throw noDataError("Tax", "country spec lookup");

  const degraded: string[] = [];
  const taxRates: TaxRate[] = r3.status === "fulfilled" ? r3.value.data : [];
  if (r3.status === "rejected") degraded.push("TaxRates");
  const customersAvailable = r4.status === "fulfilled";
  const customersResponse: CustomersResponse = r4.status === "fulfilled"
    ? r4.value
    : { data: [] as CustomerRecord[], total_count: 0, has_more: false };
  if (r4.status === "rejected") degraded.push("Customers");
  const taxIds: TaxId[] = r5.status === "fulfilled" ? r5.value.data : [];
  if (r5.status === "rejected") degraded.push("TaxIds");

  // ── Step 2: Transform ───────────────────────────────────────
  const jurisdictionRegistrations = r1.value.data
    .filter((r) => r.country === countryUpper)
    .sort((a, b) => b.active_from - a.active_from);

  const jurisdictionRates = taxRates
    .filter((r) => r.country === countryUpper)
    .sort((a, b) => b.percentage - a.percentage);

  const rawTotalCount = customersAvailable
    ? (customersResponse.total_count ?? customersResponse.data.length)
    : null;
  const exposure = computeCustomerExposure(customersResponse.data, rawTotalCount);

  const jurisdictionVatIds = taxIds.filter((t) => t.country === countryUpper);

  const registrationStatus = computeRegistrationStatus(jurisdictionRegistrations);
  const activeRateCount = jurisdictionRates.filter((r) => r.active === true).length;
  const readinessFlags = computeReadinessFlags(
    registrationStatus, activeRateCount, exposure, jurisdictionVatIds,
  );

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = jurisdictionRates.length;
  const shownRates = jurisdictionRates.slice(0, maxResults);
  const shownVatIds = jurisdictionVatIds.slice(0, maxResults);

  const contextLine = `Jurisdiction compliance assessment for ${countryUpper}: registration=${registrationStatus}, ${exposure.totalCount ?? "unknown"} customers exposed, ${activeRateCount} active tax rates, ${readinessFlags.length} readiness flags`;

  const content = [
    contextLine,
    buildRegistrationStatus(countryUpper, registrationStatus, jurisdictionRegistrations),
    buildCountryRequirements(r2.value),
    buildTaxRatesTable(shownRates),
    buildCustomerExposure(exposure),
    buildVatIdsTable(shownVatIds),
    buildReadinessFlags(readinessFlags),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownRates.length, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Registration status values: 'ACTIVE' means currently registered and collecting tax in this jurisdiction; 'SCHEDULED' means registration submitted with a future active_from date; 'NOT_REGISTERED' means no registration record found for this country.",
    "Country spec verification_fields list required documentation types (e.g., individual.first_name, company.tax_id) for onboarding new customers in this jurisdiction.",
    "Tax rates with inclusive=true are already embedded in the displayed price; rates with inclusive=false are added on top of the listed price at checkout.",
    "Platform-level tax_ids (/v1/tax_ids) represent the merchant's own VAT/GST registration numbers used on outgoing invoices, distinct from customer tax IDs stored at /v1/customers/{customer}/tax_ids.",
  ];

  if (registrationStatus === "NOT_REGISTERED") {
    hints.push(`No active tax registration found for ${countryUpper}. Review country spec requirements and consult local tax counsel before invoicing customers in this jurisdiction.`);
  }
  if ((exposure.totalCount ?? 0) > 0 && registrationStatus !== "ACTIVE") {
    hints.push(`${exposure.totalCount} customers already have billing addresses in ${countryUpper} but no active tax registration exists — this may represent a current compliance gap requiring immediate review.`);
  }
  if (activeRateCount === 0) {
    hints.push(`No tax rates are configured for ${countryUpper}. Tax rates must be created via /v1/tax_rates before Stripe Tax can calculate amounts for customers in this jurisdiction.`);
  }
  if (jurisdictionVatIds.length === 0) {
    hints.push(`No platform VAT/GST registration ID found for ${countryUpper}. A registration number may be legally required on invoices sent to customers in this jurisdiction depending on local law.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void JurisdictionComplianceAssessmentInput;
