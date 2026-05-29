import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import type { DbSubnetGroupsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeDBSubnetGroupsCommand } from "@aws-sdk/client-rds";

export const dbSubnetGroupsHandler = async (
  rawParams: DbSubnetGroupsParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DbSubnetGroupsParams;

  const cmd = params.subnet_group_name
    ? new DescribeDBSubnetGroupsCommand({ DBSubnetGroupName: params.subnet_group_name })
    : new DescribeDBSubnetGroupsCommand({});

  const response = await ctx.provider.rds.send(cmd);
  const groups = response.DBSubnetGroups ?? [];

  if (groups.length === 0) {
    throw noDataError(params.subnet_group_name ?? "subnet groups", "this account/region");
  }

  const sections: string[] = [];
  sections.push(`## DB Subnet Groups (${groups.length})`);
  sections.push("");

  const headers = ["Name", "VPC", "Status", "Subnets", "AZs", "Description"];
  const rows = groups.map(g => {
    const subnets = g.Subnets ?? [];
    const azs = [...new Set(subnets.map(s => s.SubnetAvailabilityZone?.Name ?? ""))].filter(Boolean);
    return {
      Name: sanitizeForOutput(g.DBSubnetGroupName ?? ""),
      VPC: sanitizeForOutput(g.VpcId ?? "N/A"),
      Status: sanitizeForOutput(g.SubnetGroupStatus ?? ""),
      Subnets: `${subnets.length}`,
      AZs: azs.join(" "),
      Description: sanitizeForOutput(g.DBSubnetGroupDescription ?? "").slice(0, 50),
    };
  });

  sections.push(formatCSV(headers, rows));

  // Detail for single group
  if (groups.length === 1 && groups[0]) {
    const g = groups[0];
    sections.push("");
    sections.push("## Subnet Detail");
    const sHeaders = ["SubnetId", "AZ", "Status"];
    const sRows = (g.Subnets ?? []).map(s => ({
      SubnetId: sanitizeForOutput(s.SubnetIdentifier ?? ""),
      AZ: sanitizeForOutput(s.SubnetAvailabilityZone?.Name ?? ""),
      Status: sanitizeForOutput(s.SubnetStatus ?? ""),
    }));
    sections.push(formatCSV(sHeaders, sRows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, groups.length, groups.length, 0);

  const hints: string[] = [
    "DB subnet groups define which subnets/AZs RDS can use",
    "Use tl_db_security_audit to check network isolation of instances",
    "Ensure subnet groups span at least 2 AZs for Multi-AZ deployments",
  ];

  return { content: trimmed, hints, pagination };
};
