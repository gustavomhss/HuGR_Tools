import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { EmailForwardingVerificationInput } from "./schema.js";
import type { EmailForwardingVerificationParams } from "./types.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import {
  fetchZone,
  fetchEmailRouting,
  fetchRoutingRules,
  fetchCatchAll,
  fetchDestinationAddresses,
  fetchDnsRecords,
  fetchEmailRoutingDns,
} from "./fetchers.js";
import {
  extractZoneInfo,
  extractRoutingStatus,
  extractForwardingRules,
  extractCatchAllRule,
  extractDestinationAddresses,
  extractRelevantDnsRecords,
  extractRequiredDnsRecords,
  computeDnsAnalysis,
  computeRuleValidation,
  buildVerificationSummary,
} from "./synthesize.js";
import {
  buildVerificationSummarySection,
  buildZoneRoutingSection,
  buildForwardingRulesSection,
  buildCatchAllSection,
  buildDestinationAddressesSection,
  buildDnsRecordsSection,
  buildDnsAnalysisSection,
  buildHints,
} from "./format.js";

// ─── Handler ──────────────────────────────────────────────────────

export const emailForwardingVerificationHandler = async (
  params: EmailForwardingVerificationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch zone (CRITICAL - sequential)
  const zoneResponse = await fetchZone(ctx, params.zone_id);
  const zoneInfo = extractZoneInfo(zoneResponse.result);
  if (!zoneInfo.account_id) throw noDataError("Zone", `zone ${params.zone_id}`);

  // Step 2: Parallel fetch (c2-c7)
  const [r2, r3, r4, r5, r6, r7] = await Promise.allSettled([
    fetchEmailRouting(ctx, params.zone_id),
    fetchRoutingRules(ctx, params),
    fetchCatchAll(ctx, params.zone_id),
    fetchDestinationAddresses(ctx, zoneInfo.account_id),
    fetchDnsRecords(ctx, params.zone_id),
    fetchEmailRoutingDns(ctx, params.zone_id),
  ]);

  const routingData = r2.status === "fulfilled" ? r2.value : null;
  if (!routingData) throw noDataError("EmailRouting", `zone ${params.zone_id}`);
  const dnsData = r6.status === "fulfilled" ? r6.value : null;
  if (!dnsData) throw noDataError("DnsRecord", `zone ${params.zone_id}`);

  // Step 3: Extract results
  const routingStatus = extractRoutingStatus(routingData.result);
  const forwardingRules = r3.status === "fulfilled"
    ? extractForwardingRules(r3.value.result, params)
    : [];
  const catchAllRule = r4.status === "fulfilled" ? extractCatchAllRule(r4.value.result) : null;
  const destinations = r5.status === "fulfilled"
    ? extractDestinationAddresses(r5.value.result)
    : [];
  const relevantDnsRecords = extractRelevantDnsRecords(dnsData.result);
  const requiredDnsRecords = r7.status === "fulfilled"
    ? extractRequiredDnsRecords(r7.value.result)
    : [];

  // Step 4: Compute
  const dnsAnalysis = computeDnsAnalysis(relevantDnsRecords, requiredDnsRecords);
  const ruleValidation = computeRuleValidation(forwardingRules, params.expected_forwarding_rules as Array<{ source: string; destination: string }> | undefined);
  const summary = buildVerificationSummary(
    zoneInfo, routingStatus, forwardingRules, catchAllRule, destinations, dnsAnalysis, ruleValidation,
  );

  // Step 5: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxRules = getMaxResults("concise");
  const contextLine =
    `Email routing verification for zone ${zoneInfo.name} (${params.zone_id}): ` +
    `${summary.rules_count} forwarding rules, ` +
    `${summary.verified_destinations}/${summary.total_destinations} destinations verified, ` +
    `${summary.dns_conflicts_count} DNS conflicts`;

  const sections = [
    buildVerificationSummarySection(summary),
    buildZoneRoutingSection(zoneInfo, routingStatus),
    buildForwardingRulesSection(forwardingRules, maxRules),
    buildCatchAllSection(catchAllRule),
    buildDestinationAddressesSection(destinations),
    buildDnsRecordsSection(relevantDnsRecords),
    buildDnsAnalysisSection(dnsAnalysis),
  ].join("\n\n");

  const content = `${contextLine}\n\n${sections}`;
  const totalRows = forwardingRules.length + destinations.length + relevantDnsRecords.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalRows, totalRows, 0,
  );

  // Step 6: Hints
  const hints = buildHints(summary, catchAllRule, ruleValidation, zoneInfo.name);

  return { content: trimmed, hints, pagination };
};

// Satisfy unused import lint rule
void EmailForwardingVerificationInput;
