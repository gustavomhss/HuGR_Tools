import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { CampaignIocInvestigationInput } from "./schema.js";
import type { CampaignIocInvestigationParams } from "./types.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import {
  fetchCampaignEvent,
  fetchCampaignIndicators,
  fetchDomainIntel,
  fetchIpIntel,
  fetchAttackSurfaceIssues,
} from "./fetchers.js";
import {
  classifyIocs,
  enrichDomainIocs,
  enrichIpIocs,
  buildExposureAssessment,
  buildIntelligenceBrief,
} from "./synthesize.js";
import {
  buildOutputContent,
  buildHints,
} from "./format.js";
import type {
  DomainIntelRecord,
  IpIntelRecord,
  AttackSurfaceIssue,
} from "./types.js";

// ─── Handler ─────────────────────────────────────────────────────

export const campaignIocInvestigationHandler = async (
  rawParams: CampaignIocInvestigationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as CampaignIocInvestigationParams;

  // Step 1: Fetch critical endpoints (sequential)
  const campaignEvent = await fetchCampaignEvent(ctx, params.account_id, params.event_id);
  if (!campaignEvent) throw noDataError("Campaign", `event ${params.event_id}`);

  const indicators = await fetchCampaignIndicators(ctx, params.account_id);

  // Step 2: Classify IOCs (t2)
  const maxDomain = params.max_domain_iocs ?? 10;
  const maxIp = params.max_ip_iocs ?? 10;
  const { domain_iocs, ip_iocs } = classifyIocs(
    indicators,
    params.event_id,
    maxDomain,
    maxIp,
  );

  // Step 3: Parallel enrichment (c3, c4, c5)
  const [r3, r4, r5] = await Promise.allSettled([
    fetchDomainIntel(ctx, params.account_id, domain_iocs.map(d => d.value)),
    fetchIpIntel(ctx, params.account_id, ip_iocs.map(i => i.value)),
    fetchAttackSurfaceIssues(ctx, params.account_id),
  ]);

  const domainIntelList: DomainIntelRecord[] =
    r3.status === "fulfilled" ? r3.value : [];
  const ipIntelList: IpIntelRecord[] =
    r4.status === "fulfilled" ? r4.value : [];
  const surfaceIssues: AttackSurfaceIssue[] =
    r5.status === "fulfilled" ? (r5.value.issues ?? []) : [];

  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("DomainIntel");
  if (r4.status === "rejected") degraded.push("IpIntel");
  if (r5.status === "rejected") degraded.push("AttackSurface");

  // Steps t3–t6: Transform
  const enrichedDomainIocs = enrichDomainIocs(domain_iocs, domainIntelList);
  const enrichedIpIocs = enrichIpIocs(ip_iocs, ipIntelList);
  const exposureAssessment = buildExposureAssessment(
    enrichedDomainIocs,
    enrichedIpIocs,
    surfaceIssues,
  );
  const brief = buildIntelligenceBrief(
    enrichedDomainIocs,
    enrichedIpIocs,
    exposureAssessment,
    campaignEvent,
  );

  // Step 4: Format output
  const maxIocs = getMaxResults("concise");
  const total = brief.all_iocs.length;
  const shownIocs = brief.all_iocs.slice(0, maxIocs);

  const contextLine =
    `Campaign ${params.event_id}: ${total} IOCs extracted ` +
    `(${enrichedDomainIocs.length} domain, ${enrichedIpIocs.length} IP), ` +
    `${exposureAssessment.exposed_issues.length} matched attack surface — ` +
    `exposure score ${exposureAssessment.exposure_score}%`;

  const rawContent = buildOutputContent(
    contextLine,
    campaignEvent,
    shownIocs,
    brief,
    exposureAssessment,
  );

  const budget = getTokenBudget("concise", ctx.env);
  const { content, pagination } = enforceTokenBudget(
    rawContent, budget, total, shownIocs.length, 0,
  );

  // Step 5: Hints
  const hints = buildHints(
    exposureAssessment,
    domain_iocs,
    ip_iocs,
    campaignEvent,
    brief.all_iocs,
    degraded,
  );

  return { content, hints, pagination };
};

// Suppress unused import warning
void CampaignIocInvestigationInput;
