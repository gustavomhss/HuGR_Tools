import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { DnsFailoverReadinessParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import {
  ListResourceRecordSetsCommand,
} from "@aws-sdk/client-route-53";

export const dnsFailoverReadinessHandler = async (params: DnsFailoverReadinessParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  validateRequiredString(params as Record<string, unknown>, "hosted_zone_id");

  const recordsResp = await ctx.provider.route53.send(
    new ListResourceRecordSetsCommand({ HostedZoneId: params.hosted_zone_id }),
  );
  const records = recordsResp.ResourceRecordSets ?? [];

  const failoverRecords = records.filter(r => r.Failover);
  const sections: string[] = [];
  sections.push(`## DNS Failover Readiness`);
  sections.push(`Total records: ${records.length} | Failover records: ${failoverRecords.length}`);

  if (failoverRecords.length === 0) {
    sections.push("\nNo failover-configured records found in this zone.");
  }

  for (const rec of failoverRecords) {
    const name = sanitizeForOutput(rec.Name ?? "");
    const type = sanitizeForOutput(rec.Type ?? "");
    const failover = sanitizeForOutput(rec.Failover ?? "");
    const setId = sanitizeForOutput(rec.SetIdentifier ?? "");
    const hasHC = rec.HealthCheckId ? "yes" : "no";
    sections.push(`\n  ${name} ${type} — ${failover} (set: ${setId}, health check: ${hasHC})`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_dns_health_check_status to verify health check status"], pagination };
};
