import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { DnsHealthCheckStatusParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListHealthChecksCommand,
  GetHealthCheckStatusCommand,
} from "@aws-sdk/client-route-53";

export const dnsHealthCheckStatusHandler = async (params: DnsHealthCheckStatusParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  const checksResp = await ctx.provider.route53.send(new ListHealthChecksCommand({ MaxItems: params.max_checks ?? 50 }));
  const checks = checksResp.HealthChecks ?? [];
  if (checks.length === 0) throw noDataError("health checks", "this account/region");

  const sections: string[] = [];
  sections.push(`## DNS Health Checks (${checks.length})`);

  for (const hc of checks) {
    const id = hc.Id ?? "";
    const cfg = hc.HealthCheckConfig;
    const fqdn = sanitizeForOutput(cfg?.FullyQualifiedDomainName ?? "N/A");
    const type = sanitizeForOutput(cfg?.Type ?? "unknown");
    const port = cfg?.Port ?? 0;
    const path = sanitizeForOutput(cfg?.ResourcePath ?? "/");

    const statusResp = await ctx.provider.route53.send(new GetHealthCheckStatusCommand({ HealthCheckId: id }));
    const observations = statusResp.HealthCheckObservations ?? [];
    const latest = observations[0];
    const status = sanitizeForOutput(latest?.StatusReport?.Status ?? "unknown");

    sections.push(`\n### ${fqdn} (${type}:${port}${path})`);
    sections.push(`  Status: ${status}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_dns_failover_readiness for failover assessment"], pagination };
};
