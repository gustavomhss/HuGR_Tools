import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { DnsZoneAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListHostedZonesCommand,
  GetHostedZoneCommand,
} from "@aws-sdk/client-route-53";

export const dnsZoneAuditHandler = async (params: DnsZoneAuditParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  const maxZones = params.max_zones ?? 50;

  const zonesResp = await ctx.provider.route53.send(new ListHostedZonesCommand({ MaxItems: maxZones }));
  const zones = zonesResp.HostedZones ?? [];
  if (zones.length === 0) throw noDataError("hosted zones", "this account/region");

  const sections: string[] = [];
  sections.push(`## DNS Zone Audit (${zones.length} zones)`);

  for (const zone of zones) {
    const id = zone.Id ?? "";
    const name = sanitizeForOutput(zone.Name ?? "");
    const priv = zone.Config?.PrivateZone ? "private" : "public";
    const records = zone.ResourceRecordSetCount ?? 0;

    const detail = await ctx.provider.route53.send(new GetHostedZoneCommand({ Id: id }));
    const ns = (detail.DelegationSet?.NameServers ?? []).slice(0, 2).join(", ");

    sections.push(`\n### ${name} (${priv})`);
    sections.push(`  Records: ${records} | NS: ${ns}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_dns_health_check_status for health check monitoring"], pagination };
};
