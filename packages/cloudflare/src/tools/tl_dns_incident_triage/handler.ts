import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { DnsIncidentTriageInput } from "./schema.js";
import type { DnsIncidentTriageParams } from "./types.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import {
  fetchZones,
  fetchZoneDetails,
  fetchDnsRecords,
  fetchDnssec,
  fetchDnsFirewall,
  fetchSecondaryDns,
} from "./fetchers.js";
import {
  extractZoneInfo,
  filterAndSortRecords,
  extractDnssecState,
  extractFirewallClusters,
  extractSecondaryConfig,
  deriveRootCause,
  buildTriageReport,
} from "./synthesize.js";
import {
  buildOutputContent,
  buildHints,
} from "./format.js";

// ─── Handler ──────────────────────────────────────────────────────

void DnsIncidentTriageInput;

export const dnsIncidentTriageHandler = async (
  params: DnsIncidentTriageParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Phase 1: parallel — zone lookup + firewall (no zone dependency)
  const [c1Result, c5Result] = await Promise.allSettled([
    fetchZones(ctx, params.domain),
    fetchDnsFirewall(ctx, params.account_id),
  ]);

  // t1: Extract zone_id (CRITICAL)
  const c1Response = c1Result.status === "fulfilled" ? c1Result.value : null;
  if (!c1Response?.result?.length) throw noDataError("Zone", `domain ${params.domain}`);
  const matchedZone = c1Response.result.find(
    (z) => z.name.toLowerCase() === params.domain.toLowerCase(),
  );
  if (!matchedZone) throw noDataError("Zone", `domain ${params.domain}`);
  const zoneId = matchedZone.id;

  // Phase 2: parallel — zone details, records, DNSSEC, secondary DNS
  const [c2Result, c3Result, c4Result, c6Result] = await Promise.allSettled([
    fetchZoneDetails(ctx, zoneId),
    fetchDnsRecords(ctx, zoneId),
    fetchDnssec(ctx, zoneId),
    fetchSecondaryDns(ctx, zoneId),
  ]);

  const degraded: string[] = [];

  // t2: Zone info (CRITICAL)
  const c2Response = c2Result.status === "fulfilled" ? c2Result.value : null;
  if (!c2Response?.result) throw noDataError("Zone", `domain ${params.domain}`);
  const zoneInfo = extractZoneInfo(c2Response.result);
  const zoneDeactivated = zoneInfo.status !== "active" || zoneInfo.paused === true;

  // t3: DNS records
  if (c3Result.status === "rejected") degraded.push("DnsRecords");
  const rawRecords = c3Result.status === "fulfilled" ? (c3Result.value?.result ?? []) : [];
  const sortedRecords = filterAndSortRecords(rawRecords, params.record_types ?? []);
  const dnsRecordCount = sortedRecords.length;

  // t4: DNSSEC state (ENRICHMENT)
  if (c4Result.status === "rejected") degraded.push("DnssecInfo");
  const dnssecState = extractDnssecState(
    c4Result.status === "fulfilled" ? c4Result.value?.result : null,
  );
  const dnssecBroken = dnssecState.status === "error";

  // t5: Firewall clusters (ENRICHMENT)
  if (c5Result.status === "rejected") degraded.push("DnsFirewall");
  const { clusters: firewallClusters, interferencePossible } = extractFirewallClusters(
    c5Result.status === "fulfilled" ? c5Result.value?.result : null,
  );

  // t6: Secondary DNS config (ENRICHMENT)
  if (c6Result.status === "rejected") degraded.push("SecondaryDns");
  const secondaryConfig = extractSecondaryConfig(
    c6Result.status === "fulfilled" ? c6Result.value?.result : null,
  );

  // t7: Root cause
  const { root_cause, resolution } = deriveRootCause(
    zoneDeactivated, dnsRecordCount, dnssecBroken,
    secondaryConfig, interferencePossible, params.incident_type,
  );

  // t8: Assemble triage report
  const report = buildTriageReport(
    root_cause, resolution, zoneInfo, dnsRecordCount,
    dnssecState, firewallClusters, interferencePossible, secondaryConfig, sortedRecords,
  );

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxRecords = getMaxResults("concise");
  const shownRecords = sortedRecords.slice(0, maxRecords);
  const content = buildOutputContent(params, report, shownRecords, degraded);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, sortedRecords.length, shownRecords.length, 0,
  );

  const hints = buildHints(report, degraded);
  return { content: trimmed, hints, pagination };
};
