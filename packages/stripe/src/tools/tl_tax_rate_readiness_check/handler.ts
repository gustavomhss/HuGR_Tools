import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { TaxRateReadinessCheckInput } from "./schema.js";
import type {
  TaxRateReadinessCheckParams,
  TaxRateItem,
  TaxRateList,
  TaxRateDetail,
  TaxRegistrationItem,
  TaxRegistrationList,
  CountrySpec,
  RateTemplate,
  CoverageStatus,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { validateRequiredString, isFeatureNotActivatedError, featureNotActivatedResult } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchTaxRates(ctx: ToolContext<StripeClient>, limit: number): Promise<TaxRateList> {
  return ctx.provider.get<TaxRateList>("/v1/tax_rates", {
    active: "true",
    limit: String(limit),
  });
}

async function fetchTaxRate(ctx: ToolContext<StripeClient>, taxRateId: string): Promise<TaxRateDetail> {
  return ctx.provider.get<TaxRateDetail>(`/v1/tax_rates/${taxRateId}`);
}

async function fetchRegistrations(ctx: ToolContext<StripeClient>): Promise<TaxRegistrationList> {
  return ctx.provider.get<TaxRegistrationList>("/v1/tax/registrations", {
    status: "all",
    limit: "100",
  });
}

async function fetchCountrySpec(ctx: ToolContext<StripeClient>, country: string): Promise<CountrySpec> {
  return ctx.provider.get<CountrySpec>(`/v1/country_specs/${country}`);
}

// ─── Transform helpers ────────────────────────────────────────────

function filterCountryRates(data: TaxRateItem[], country: string): TaxRateItem[] {
  return [...data]
    .filter((r) => r.country?.toUpperCase() === country)
    .sort((a, b) => a.percentage - b.percentage);
}

function filterCountryRegistrations(
  data: TaxRegistrationItem[],
  country: string,
): TaxRegistrationItem[] {
  return [...data]
    .filter((r) => r.country?.toUpperCase() === country)
    .sort((a, b) => b.active_from - a.active_from);
}

function extractRateTemplate(detail: TaxRateDetail): RateTemplate {
  return {
    id: detail.id,
    display_name: detail.display_name,
    description: detail.description,
    percentage: detail.percentage,
    inclusive: detail.inclusive,
    tax_type: detail.tax_type,
    jurisdiction: detail.jurisdiction,
    country: detail.country,
    state: detail.state,
    metadata: detail.metadata,
  };
}

function deriveTemplateFromRate(rate: TaxRateItem): RateTemplate {
  return {
    id: rate.id,
    display_name: rate.display_name,
    description: rate.description,
    percentage: rate.percentage,
    inclusive: rate.inclusive,
    tax_type: rate.tax_type,
    jurisdiction: rate.jurisdiction,
    country: rate.country,
    state: rate.state,
    metadata: null,
  };
}

async function resolveRateTemplate(
  ctx: ToolContext<StripeClient>,
  taxRateId: string | undefined,
  countryRates: TaxRateItem[],
): Promise<RateTemplate | null> {
  const templateId = taxRateId ?? countryRates[0]?.id;
  if (!templateId) return null;
  try {
    const detail = await fetchTaxRate(ctx, templateId);
    return extractRateTemplate(detail);
  } catch {
    return countryRates[0] ? deriveTemplateFromRate(countryRates[0]) : null;
  }
}

function computeCoverage(
  registrations: TaxRegistrationItem[],
  effectiveDate: number,
): CoverageStatus {
  const gaps: TaxRegistrationItem[] = [];
  let activeRegistration: TaxRegistrationItem | null = null;

  for (const reg of registrations) {
    const coversDate =
      reg.active_from <= effectiveDate &&
      (reg.expires_at === null || reg.expires_at > effectiveDate);
    const isCovered = coversDate && reg.status === "active";
    if (isCovered && activeRegistration === null) {
      activeRegistration = reg;
    } else {
      gaps.push(reg);
    }
  }

  const covered = activeRegistration !== null;
  const readinessLabel: "READY" | "NOT_READY" | "NO_REGISTRATION" =
    registrations.length === 0 ? "NO_REGISTRATION" : covered ? "READY" : "NOT_READY";

  return { covered, activeRegistration, gaps, readinessLabel };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatDateStr(ts: number | null | undefined): string {
  if (ts == null) return "—";
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

function buildReadinessSummary(
  country: string,
  rateCount: number,
  coverageStatus: CoverageStatus,
  effectiveDate: number,
): string {
  const activeReg = coverageStatus.activeRegistration?.id ?? "none";
  return [
    "## Readiness Summary",
    `Country: ${country}`,
    `Rate Count: ${rateCount}`,
    `Readiness: ${coverageStatus.readinessLabel}`,
    `Effective Date: ${formatDateStr(effectiveDate)}`,
    `Active Registration: ${activeReg}`,
  ].join("\n");
}

function buildRateTable(shownRates: TaxRateItem[]): string {
  if (shownRates.length === 0) return "No active tax rates found for this country.";
  const headers = ["ID", "Display Name", "Percentage", "Type", "Inclusive", "Jurisdiction"];
  const rows: Record<string, string>[] = shownRates.map((r) => ({
    "ID": r.id,
    "Display Name": r.display_name,
    "Percentage": String(r.percentage),
    "Type": r.tax_type,
    "Inclusive": r.inclusive ? "yes" : "no",
    "Jurisdiction": r.jurisdiction ?? r.country,
  }));
  return formatCSV(headers, rows);
}

function buildRateTemplateSection(template: RateTemplate | null): string {
  if (template === null) return "## Rate Creation Template\nNo template available.";
  return [
    "## Rate Creation Template",
    `ID: ${template.id}`,
    `Display Name: ${template.display_name}`,
    `Description: ${template.description ?? "—"}`,
    `Percentage: ${template.percentage}`,
    `Type: ${template.tax_type}`,
    `Inclusive: ${template.inclusive ? "yes" : "no"}`,
    `Jurisdiction: ${template.jurisdiction ?? "—"}`,
    `Country: ${template.country}`,
    `State: ${template.state ?? "—"}`,
  ].join("\n");
}

function buildRegistrationTable(shownRegs: TaxRegistrationItem[]): string {
  if (shownRegs.length === 0) return "No registrations found for this country.";
  const headers = ["ID", "Status", "Active From", "Expires At"];
  const rows: Record<string, string>[] = shownRegs.map((r) => ({
    "ID": r.id,
    "Status": r.status,
    "Active From": formatDateStr(r.active_from),
    "Expires At": formatDateStr(r.expires_at),
  }));
  return formatCSV(headers, rows);
}

function buildJurisdictionSection(spec: CountrySpec | null): string {
  if (spec === null) return "## Jurisdiction Constraints\nData unavailable.";
  return [
    "## Jurisdiction Constraints",
    `Default Currency: ${spec.default_currency?.toUpperCase() ?? "—"}`,
    `Payment Methods: ${spec.supported_payment_methods?.join(", ") ?? "—"}`,
    `Payment Currencies: ${spec.supported_payment_currencies?.join(", ") ?? "—"}`,
    `Company Required Fields: ${spec.verification_fields?.company?.minimum?.join(", ") || "—"}`,
    `Individual Required Fields: ${spec.verification_fields?.individual?.minimum?.join(", ") || "—"}`,
  ].join("\n");
}

function buildHints(
  country: string,
  rateCount: number,
  coverageStatus: CoverageStatus,
  rateTemplate: RateTemplate | null,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Tax rate percentage is stored as a decimal value (e.g., 19.0 means 19% VAT, 8.5 means 8.5% sales tax).",
    "Registration must have status='active' and active_from <= effective_date to legally collect taxes in a jurisdiction on that date.",
    "Inclusive rates embed the tax in the stated price; exclusive rates add tax on top of the stated price.",
    "Country code must be ISO 3166-1 alpha-2 uppercase (e.g., 'DE' for Germany, 'FR' for France, 'GB' for United Kingdom).",
  ];
  if (coverageStatus.readinessLabel === "NO_REGISTRATION") {
    hints.push(
      `No tax registrations found for ${country}. Registration is required before collecting tax in a new jurisdiction. Consider using tl_jurisdiction_compliance_assessment to complete new-market registration before rolling out this rate.`,
    );
  }
  if (coverageStatus.readinessLabel === "NOT_READY") {
    hints.push(
      `Registration exists for ${country} but does not cover the intended effective date. Update the registration active_from or expires_at fields before rolling out the rate change.`,
    );
  }
  if (rateCount === 0) {
    hints.push(
      `No existing active tax rates found for ${country}. No creation template is available — populate all rate fields manually when creating the new rate.`,
    );
  }
  if (rateTemplate === null) {
    hints.push(
      `Rate creation template could not be loaded. Provide a valid tax_rate_id parameter to surface a specific rate as the creation template.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable.`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const taxRateReadinessCheckHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "country");
  const params = rawParams as unknown as TaxRateReadinessCheckParams;
  const countryUpper = params.country.toUpperCase();
  const effectiveDate = params.effective_date ?? Math.floor(Date.now() / 1000);

  // Step 1: Fetch c1, c3, c4 in parallel (c2 depends on c1)
  const [r1, r3, r4] = await Promise.allSettled([
    fetchTaxRates(ctx, params.limit ?? 100),
    fetchRegistrations(ctx),
    fetchCountrySpec(ctx, countryUpper),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;
  if (r3.status === "rejected") {
    const activationMsg = isFeatureNotActivatedError(r3.reason);
    if (activationMsg) return featureNotActivatedResult("Tax Rate Readiness Check", activationMsg);
    throw r3.reason as Error;
  }

  const countrySpec = r4.status === "fulfilled" ? r4.value : null;
  const degraded: string[] = r4.status === "rejected" ? ["CountrySpec"] : [];

  // t1: filter & sort rates by country
  const countryRates = filterCountryRates(r1.value.data ?? [], countryUpper);

  // Step 2: Fetch c2 (ENRICHMENT — depends on c1)
  const rateTemplate = await resolveRateTemplate(ctx, params.tax_rate_id, countryRates);

  // t3: filter & sort registrations by country
  const countryRegistrations = filterCountryRegistrations(r3.value.data ?? [], countryUpper);

  // t4: compute coverage status
  const coverageStatus = computeCoverage(countryRegistrations, effectiveDate);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = countryRates.length;
  const shownRates = countryRates.slice(0, maxResults);
  const shownRegs = countryRegistrations.slice(0, maxResults);

  const contextLine = `Tax rate readiness check for ${countryUpper} — ${total} existing active rate(s), registration status: ${coverageStatus.readinessLabel}`;
  const content = [
    contextLine,
    "",
    buildReadinessSummary(countryUpper, total, coverageStatus, effectiveDate),
    "",
    "## Existing Tax Rates",
    buildRateTable(shownRates),
    "",
    buildRateTemplateSection(rateTemplate),
    "",
    "## Registration Coverage",
    buildRegistrationTable(shownRegs),
    "",
    buildJurisdictionSection(countrySpec),
  ].join("\n");

  const paginationTotal = total || countryRegistrations.length || 1;
  const paginationShown = shownRates.length || shownRegs.length || 1;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    paginationTotal,
    paginationShown,
    0,
  );

  // Step 4: Build hints
  const hints = buildHints(countryUpper, total, coverageStatus, rateTemplate, degraded);

  return { content: trimmed, hints, pagination };
};

void TaxRateReadinessCheckInput;
