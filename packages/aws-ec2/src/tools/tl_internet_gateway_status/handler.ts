import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { InternetGatewayStatusParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeInternetGatewaysCommand, type Filter } from "@aws-sdk/client-ec2";

export const internetGatewayStatusHandler = async (
  rawParams: InternetGatewayStatusParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const filters: Filter[] = [];
  if (params.vpc_id) {
    filters.push({ Name: "attachment.vpc-id", Values: [params.vpc_id] });
  }

  const response = await ctx.provider.ec2.send(new DescribeInternetGatewaysCommand({
    Filters: filters.length > 0 ? filters : undefined,
  }));

  const igws = response.InternetGateways ?? [];
  if (igws.length === 0) {
    throw noDataError("internet gateways", params.vpc_id ? `vpc=${params.vpc_id}` : "this account/region");
  }

  let detachedCount = 0;
  const sections: string[] = [];
  sections.push(`## Internet Gateways (${igws.length})`);
  sections.push("");

  const headers = ["IGW_ID", "Name", "VPC", "State"];
  const rows = igws.map(igw => {
    const name = igw.Tags?.find(t => t.Key === "Name")?.Value ?? "-";
    const attachment = igw.Attachments?.[0];
    const vpcId = attachment?.VpcId ?? "detached";
    const state = attachment?.State ?? "detached";
    if (!attachment) detachedCount++;
    return {
      IGW_ID: sanitizeForOutput(igw.InternetGatewayId ?? ""),
      Name: sanitizeForOutput(name),
      VPC: sanitizeForOutput(vpcId),
      State: sanitizeForOutput(state),
    };
  });
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, igws.length, igws.length, 0);

  const hints: string[] = [
    "Use tl_vpc_topology_snapshot for full VPC topology",
    "Use tl_route_table_analysis to verify routes point to these gateways",
    ...(detachedCount > 0 ? [`${detachedCount} detached IGW(s) — consider cleaning up`] : []),
  ];

  return { content: trimmed, hints };
};
