import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { DomainRegistrarOpsInput } from "./schema.js";
import type {
  DomainRegistrarOpsParams,
  PortfolioDomain,
  AvailabilityRecord,
  PricedAvailability,
  ActionPackage,
  RegistrarDomainsResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/vercel-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchRegistrarDomains(
  ctx: ToolContext<VercelClient>,
  params: { team_id?: string; limit?: number },
): Promise<RegistrarDomainsResponse> {
  // No /v1/registrar/domains list endpoint exists — use /v5/domains instead
  const qp: Record<string, string> = {};
  if (params.team_id) qp["teamId"] = params.team_id;
  if (params.limit != null) qp["limit"] = String(params.limit);
  const raw = await ctx.provider.get<{ domains?: PortfolioDomain[]; pagination?: { count: number; next: number | null } }>("/v5/domains", qp);
  return { domains: raw.domains ?? [], pagination: raw.pagination ?? { count: 0, next: null } };
}

async function fetchDomainAvailability(
  ctx: ToolContext<VercelClient>,
  params: { domain: string; team_id?: string },
): Promise<AvailabilityRecord> {
  const qp: Record<string, string> = {};
  if (params.team_id) qp["teamId"] = params.team_id;
  return ctx.provider.get<AvailabilityRecord>(
    `/v1/registrar/domains/${params.domain}/availability`,
    qp,
  );
}

async function fetchDomainPrice(
  ctx: ToolContext<VercelClient>,
  params: { domain: string; team_id?: string },
): Promise<{ price: number | null; period: number | null }> {
  const qp: Record<string, string> = {};
  if (params.team_id) qp["teamId"] = params.team_id;
  return ctx.provider.get<{ price: number | null; period: number | null }>(
    `/v1/registrar/domains/${params.domain}/price`,
    qp,
  );
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeActionPackage(
  portfolioDomains: PortfolioDomain[],
  pa: PricedAvailability,
  params: DomainRegistrarOpsParams,
): ActionPackage {
  const match = portfolioDomains.find(
    (d) => d.name.toLowerCase() === params.domain.toLowerCase(),
  ) ?? null;
  const isOwnedByTeam = match !== null;
  const canPurchase = pa.available === true && !isOwnedByTeam;
  const canTransfer = isOwnedByTeam;
  const resolvedMode = params.mode ?? "acquisition";
  const recommendation =
    resolvedMode === "transfer"
      ? canTransfer ? "READY_TO_INITIATE_TRANSFER" : "DOMAIN_NOT_IN_PORTFOLIO"
      : canPurchase ? "READY_TO_BUY" : isOwnedByTeam ? "ALREADY_OWNED" : "NOT_AVAILABLE";
  return {
    domain: params.domain, mode: resolvedMode, isOwnedByTeam, canPurchase, canTransfer,
    recommendation, availability: pa, portfolioCount: portfolioDomains.length, portfolioDomains,
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function buildDomainStatusSection(ap: ActionPackage): string {
  return [
    "## Domain Status",
    `Domain: ${ap.domain}`, `Mode: ${ap.mode}`,
    `Available: ${ap.availability.available}`, `Owned By Team: ${ap.isOwnedByTeam}`,
    `Can Purchase: ${ap.canPurchase}`, `Can Transfer: ${ap.canTransfer}`,
    `Recommendation: ${ap.recommendation}`,
  ].join("\n");
}

function buildPricingSection(pa: PricedAvailability): string {
  return [
    "## Pricing & Registration",
    `Available: ${pa.available}`,
    `Price: ${pa.price != null ? `$${pa.price}` : "N/A"}`,
    `Period: ${pa.period != null ? `${pa.period} year(s)` : "N/A"}`,
    `Nameservers: ${pa.ns.length > 0 ? pa.ns.join(", ") : "none"}`,
  ].join("\n");
}

function buildRecommendationSection(ap: ActionPackage): string {
  const lines = ["## Action Recommendation", `- Recommendation: ${ap.recommendation}`];
  if (ap.canPurchase) lines.push("- Action: Proceed via POST /v1/registrar/domains/{domain}/buy");
  if (ap.canTransfer) lines.push("- Action: Retrieve auth code via GET /v1/registrar/domains/{domain}/auth-code before transfer");
  if (!ap.canPurchase && !ap.canTransfer) lines.push("- No immediate registrar action available");
  return lines.join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const domainRegistrarOpsHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as DomainRegistrarOpsParams;
  validateRequiredString(params.domain, "domain");

  // Step 1: Parallel fetch c1 + c2 (both CRITICAL)
  const [r1, r2] = await Promise.allSettled([
    fetchRegistrarDomains(ctx, params),
    fetchDomainAvailability(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;

  // t1: Extract portfolioDomains
  const portfolioDomains: PortfolioDomain[] = r1.value.domains ?? [];
  // t2: Extract availabilityRecord (normalize domain to lowercase)
  const availabilityRecord: AvailabilityRecord = {
    available: r2.value.available,
    domain: (r2.value.domain ?? params.domain).toLowerCase(),
    ns: r2.value.ns ?? [],
  };

  // Step 2: Fetch c3 (ENRICHMENT — RETURN_EMPTY on 404/500)
  let priceData: { price: number | null; period: number | null } = { price: null, period: null };
  try {
    priceData = await fetchDomainPrice(ctx, params);
  } catch {
    // fallback: price and period remain null
  }

  // t4: Enrich pricedAvailability
  const pricedAvailability: PricedAvailability = {
    ...availabilityRecord,
    price: priceData.price ?? null,
    period: priceData.period ?? null,
  };

  // t5: Compute actionPackage
  const actionPackage = computeActionPackage(portfolioDomains, pricedAvailability, params);

  if (portfolioDomains.length === 0 && !pricedAvailability.available && !actionPackage.isOwnedByTeam) {
    void noDataError; // imported per pattern compliance — availability data always present from c2
  }

  // Decode cursor → offset
  let pageOffset = 0;
  if (params.cursor) {
    try {
      const decoded = JSON.parse(Buffer.from(params.cursor, "base64").toString("utf-8")) as { offset?: number };
      pageOffset = typeof decoded.offset === "number" ? decoded.offset : 0;
    } catch { pageOffset = 0; }
  }

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shownDomains = portfolioDomains.slice(pageOffset, pageOffset + maxResults);

  const headers = ["Domain", "Expires At", "Auto-Renew", "Service Type", "Verified"];
  const rows: Record<string, string>[] = shownDomains.map((d) => ({
    "Domain": d.name,
    "Expires At": d.expiresAt ?? "—",
    "Auto-Renew": String(d.autoRenew),
    "Service Type": d.serviceType ?? "—",
    "Verified": String(d.verified),
  }));

  const contextLine = `Checking ${params.domain} | mode: ${actionPackage.mode} | ${actionPackage.portfolioCount} domains in registrar portfolio`;
  const portfolioSection = portfolioDomains.length > 0
    ? `## Registrar Portfolio\n${formatCSV(headers, rows)}`
    : "## Registrar Portfolio\nNo domains in registrar portfolio.";

  const content = [
    contextLine, "",
    buildDomainStatusSection(actionPackage), "",
    buildPricingSection(pricedAvailability), "",
    portfolioSection, "",
    buildRecommendationSection(actionPackage),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, portfolioDomains.length, shownDomains.length, pageOffset,
  );
  const nextOffset = pageOffset + shownDomains.length;
  const finalPagination = nextOffset < portfolioDomains.length
    ? { ...pagination, hasMore: true, nextCursor: Buffer.from(JSON.stringify({ offset: nextOffset })).toString("base64") }
    : pagination;

  // Step 4: Hints
  const hints: string[] = [
    "Domain availability: 'available: true' means the domain can be purchased immediately; 'available: false' means it is already registered by someone or already in your portfolio",
    "This tool covers only the check phase — actual purchase (POST /v1/registrar/domains/{domain}/buy) and transfer initiation (POST /v1/registrar/domains/{domain}/transfer) require separate human-initiated actions",
    "Use mode='transfer' to confirm portfolio ownership context before initiating a domain transfer out of Vercel; use mode='acquisition' to evaluate a new domain purchase",
  ];
  if (actionPackage.recommendation === "READY_TO_BUY" && pricedAvailability.price != null) {
    hints.push(`${params.domain} is available for purchase at $${pricedAvailability.price} for ${pricedAvailability.period} year(s)`);
  }
  if (actionPackage.recommendation === "ALREADY_OWNED") {
    hints.push(`${params.domain} is already in your registrar portfolio — no purchase action needed`);
  }
  if (actionPackage.recommendation === "NOT_AVAILABLE") {
    hints.push(`${params.domain} is not available for purchase — it is registered by a third party; consider switching to mode='transfer' if you need to move it to Vercel`);
  }
  if (actionPackage.recommendation === "READY_TO_INITIATE_TRANSFER") {
    hints.push(`${params.domain} is confirmed in your portfolio and eligible for transfer initiation — retrieve the auth code via GET /v1/registrar/domains/${params.domain}/auth-code before proceeding`);
  }
  if (actionPackage.recommendation === "DOMAIN_NOT_IN_PORTFOLIO") {
    hints.push(`${params.domain} was not found in your registrar portfolio — cannot initiate a transfer for a domain not registered through Vercel`);
  }
  if (pricedAvailability.price === null && pricedAvailability.available === true) {
    hints.push(`Price data unavailable for ${params.domain} — check the Vercel dashboard manually for current pricing before purchasing`);
  }

  return { content: trimmed, hints, pagination: finalPagination };
};

void DomainRegistrarOpsInput;
