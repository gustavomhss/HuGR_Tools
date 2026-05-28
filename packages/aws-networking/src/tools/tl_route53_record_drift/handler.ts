import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { Route53RecordDriftParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { ListResourceRecordSetsCommand } from "@aws-sdk/client-route-53";

export const route53RecordDriftHandler = async (params: Route53RecordDriftParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  validateRequiredString(params as Record<string, unknown>, "hosted_zone_id");
  const resp = await ctx.provider.route53.send(new ListResourceRecordSetsCommand({ HostedZoneId: params.hosted_zone_id }));
  const records = resp.ResourceRecordSets ?? [];
  const sections: string[] = [];
  sections.push(`## Route53 Record Drift (${records.length} records)`);
  for (const rec of records) {
    const name = sanitizeForOutput(rec.Name ?? "");
    const type = sanitizeForOutput(rec.Type ?? "");
    const ttl = rec.TTL ?? 0;
    const values = (rec.ResourceRecords ?? []).map(r => sanitizeForOutput(r.Value ?? "")).join(", ");
    sections.push(`  ${name} ${type} TTL=${ttl}: ${values}`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_dns_zone_audit for zone-level audit"], pagination };
};
