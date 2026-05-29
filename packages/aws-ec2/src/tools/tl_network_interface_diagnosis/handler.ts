import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { NetworkInterfaceDiagnosisParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeNetworkInterfacesCommand, type Filter } from "@aws-sdk/client-ec2";

export const networkInterfaceDiagnosisHandler = async (
  rawParams: NetworkInterfaceDiagnosisParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const filters: Filter[] = [];
  if (params.instance_id) {
    filters.push({ Name: "attachment.instance-id", Values: [params.instance_id] });
  }
  if (params.vpc_id) {
    filters.push({ Name: "vpc-id", Values: [params.vpc_id] });
  }

  const response = await ctx.provider.ec2.send(new DescribeNetworkInterfacesCommand({
    Filters: filters.length > 0 ? filters : undefined,
    MaxResults: Math.min(params.limit ?? 50, 1000),
  }));

  const enis = response.NetworkInterfaces ?? [];
  if (enis.length === 0) {
    throw noDataError("network interfaces", "the specified filters");
  }

  let detachedCount = 0;
  let withPublicIp = 0;
  const typeCounts: Record<string, number> = {};

  for (const eni of enis) {
    const eniType = eni.InterfaceType ?? "unknown";
    typeCounts[eniType] = (typeCounts[eniType] ?? 0) + 1;
    if (eni.Status === "available") detachedCount++;
    if (eni.Association?.PublicIp) withPublicIp++;
  }

  const sections: string[] = [];
  sections.push(`## Network Interfaces (${enis.length})`);
  sections.push(`Detached: ${detachedCount} | With Public IP: ${withPublicIp}`);
  sections.push("");

  // Type distribution
  sections.push("Interface Type Distribution:");
  for (const [t, count] of Object.entries(typeCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${t}: ${count}`);
  }
  sections.push("");

  // ENI table
  const maxResults = getMaxResults("concise");
  const shown = enis.slice(0, maxResults);
  const headers = ["ENI_ID", "Status", "Type", "PrivateIP", "PublicIP", "VPC", "Subnet", "Instance", "SGs"];
  const rows = shown.map(eni => ({
    ENI_ID: sanitizeForOutput(eni.NetworkInterfaceId ?? ""),
    Status: sanitizeForOutput(eni.Status ?? ""),
    Type: sanitizeForOutput(eni.InterfaceType ?? ""),
    PrivateIP: sanitizeForOutput(eni.PrivateIpAddress ?? "-"),
    PublicIP: sanitizeForOutput(eni.Association?.PublicIp ?? "-"),
    VPC: sanitizeForOutput(eni.VpcId ?? "-"),
    Subnet: sanitizeForOutput(eni.SubnetId ?? "-"),
    Instance: sanitizeForOutput(eni.Attachment?.InstanceId ?? "-"),
    SGs: (eni.Groups ?? []).map(g => sanitizeForOutput(g.GroupId ?? "")).join(";") || "-",
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, enis.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_security_group_audit to audit the security groups attached to these ENIs",
    "Use tl_instance_health_triage for deep instance-level inspection",
    ...(detachedCount > 0 ? [`${detachedCount} detached ENI(s) — consider cleaning up unused interfaces`] : []),
  ];

  return { content: trimmed, hints };
};
