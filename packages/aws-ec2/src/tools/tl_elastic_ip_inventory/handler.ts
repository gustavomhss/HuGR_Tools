import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { ElasticIpInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeAddressesCommand } from "@aws-sdk/client-ec2";

export const elasticIpInventoryHandler = async (
  rawParams: ElasticIpInventoryParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const response = await ctx.provider.ec2.send(new DescribeAddressesCommand({
    AllocationIds: params.allocation_ids,
  }));

  const addresses = response.Addresses ?? [];
  if (addresses.length === 0) {
    throw noDataError("elastic IPs", "this account/region");
  }

  let unassociated = 0;
  for (const addr of addresses) {
    if (!addr.AssociationId) unassociated++;
  }

  const sections: string[] = [];
  sections.push(`## Elastic IPs (${addresses.length})`);
  sections.push(`Associated: ${addresses.length - unassociated} | Unassociated: ${unassociated}`);
  if (unassociated > 0) {
    sections.push(`WARNING: ${unassociated} unassociated EIP(s) incur charges (~$3.65/month each)`);
  }
  sections.push("");

  const headers = ["PublicIP", "AllocationID", "Instance", "ENI", "PrivateIP", "Domain"];
  const rows = addresses.map(addr => ({
    PublicIP: sanitizeForOutput(addr.PublicIp ?? ""),
    AllocationID: sanitizeForOutput(addr.AllocationId ?? ""),
    Instance: sanitizeForOutput(addr.InstanceId ?? "-"),
    ENI: sanitizeForOutput(addr.NetworkInterfaceId ?? "-"),
    PrivateIP: sanitizeForOutput(addr.PrivateIpAddress ?? "-"),
    Domain: sanitizeForOutput(addr.Domain ?? ""),
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, addresses.length, addresses.length, 0);

  const hints: string[] = [
    "Use tl_instance_health_triage to inspect the associated instance",
    "Use tl_network_interface_diagnosis for ENI details",
    ...(unassociated > 0 ? [`Release ${unassociated} unassociated EIP(s) to avoid charges`] : []),
  ];

  return { content: trimmed, hints };
};
