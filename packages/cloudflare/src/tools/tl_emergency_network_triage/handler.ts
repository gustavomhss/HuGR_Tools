import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { EmergencyNetworkTriageInput } from "./schema.js";
import type { EmergencyNetworkTriageParams } from "./types.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import {
  fetchIpsecTunnels,
  fetchGreTunnels,
  fetchRoutes,
  fetchDnsRules,
  fetchPrefixes,
  fetchAddressMaps,
} from "./fetchers.js";
import {
  mergeUnifiedTunnels,
  filterAffectedTunnels,
  extractRoutes,
  buildRouteDependencies,
  extractDnsRules,
  filterIpamPrefixes,
  extractAddressMaps,
  computeBlastRadius,
} from "./synthesize.js";
import {
  formatTunnelHealthSection,
  formatRouteDepsSection,
  formatDnsRulesSection,
  formatIpamSection,
  formatAddressMapsSection,
  formatBlastRadiusSection,
  buildHints,
} from "./format.js";

// ─── Handler ──────────────────────────────────────────────────────

void EmergencyNetworkTriageInput;

export const emergencyNetworkTriageHandler = async (
  params: EmergencyNetworkTriageParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch all data in parallel
  const [r1, r2, r3, r4, r5, r6] = await Promise.allSettled([
    fetchIpsecTunnels(ctx, params),
    fetchGreTunnels(ctx, params),
    fetchRoutes(ctx, params),
    fetchDnsRules(ctx, params),
    fetchPrefixes(ctx, params),
    fetchAddressMaps(ctx, params),
  ]);

  if (r1.status === "rejected") {
    throw noDataError("MagicTransit", `account ${params.account_id}`);
  }

  const degraded: string[] = [];
  const ipsecTunnels = r1.value.result?.ipsec_tunnels ?? [];
  const greTunnels = r2.status === "fulfilled" ? (r2.value.result?.gre_tunnels ?? []) : [];
  if (r2.status === "rejected") degraded.push("GRETunnels");
  const rawRoutes = r3.status === "fulfilled" ? (r3.value.result?.routes ?? []) : [];
  if (r3.status === "rejected") degraded.push("Routes");
  const dnsRulesDegraded = r4.status === "rejected";
  if (dnsRulesDegraded) degraded.push("DNSRules");
  const rawPrefixes = r5.status === "fulfilled" ? (r5.value.result ?? []) : [];
  if (r5.status === "rejected") degraded.push("Prefixes");
  const addressMapsDegraded = r6.status === "rejected";
  if (addressMapsDegraded) degraded.push("AddressMaps");

  // Step 2: Transform (t1-t9)
  const unifiedTunnels = mergeUnifiedTunnels(ipsecTunnels, greTunnels);
  const affectedTunnels = filterAffectedTunnels(unifiedTunnels, params.tunnel_id);
  const allRoutes = extractRoutes(rawRoutes);
  const routeDependencies = buildRouteDependencies(affectedTunnels, allRoutes);
  const dnsRules = dnsRulesDegraded ? [] : extractDnsRules(r4.status === "fulfilled" ? r4.value.result : null);
  const ipamPrefixes = filterIpamPrefixes(rawPrefixes, params.prefix_cidr);
  const rawMaps = r6.status === "fulfilled" ? (r6.value.result ?? []) : [];
  const addressMaps = extractAddressMaps(rawMaps);
  const blastRadius = computeBlastRadius(affectedTunnels, unifiedTunnels, routeDependencies, ipamPrefixes, addressMaps, dnsRules);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxTunnels = getMaxResults("concise");
  const alertType = params.alert_type ?? "unspecified";
  const contextLine = `Triage for account ${params.account_id} | Alert: ${alertType} | Tunnels: ${blastRadius.tunnel_count}/${blastRadius.total_tunnel_count} affected | Routes at risk: ${blastRadius.affected_route_count} | Unadvertised prefixes: ${blastRadius.unadvertised_prefix_count} | Escalation: ${blastRadius.escalation_level}`;
  const content = [
    contextLine,
    "",
    formatTunnelHealthSection(unifiedTunnels.slice(0, maxTunnels)),
    formatRouteDepsSection(routeDependencies),
    formatDnsRulesSection(dnsRules, dnsRulesDegraded),
    formatIpamSection(ipamPrefixes),
    formatAddressMapsSection(addressMaps, addressMapsDegraded),
    formatBlastRadiusSection(blastRadius),
  ].join("\n");

  const total = unifiedTunnels.length;
  const shown = Math.min(total, maxTunnels);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 4: Hints
  const hints = buildHints(blastRadius, affectedTunnels, alertType, degraded);

  return { content: trimmed, hints, pagination };
};
