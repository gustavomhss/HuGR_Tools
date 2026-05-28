import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkExtProvider } from "../../adapter/client.js";
import type { TransitGatewayTopologyParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  DescribeTransitGatewaysCommand,
  DescribeTransitGatewayAttachmentsCommand,
} from "@aws-sdk/client-ec2";

export const transitGatewayTopologyHandler = async (
  params: TransitGatewayTopologyParams,
  ctx: ToolContext<AwsNetworkExtProvider>,
): Promise<ToolResult> => {
  const tgwInput = params.transit_gateway_id
    ? { TransitGatewayIds: [params.transit_gateway_id] }
    : {};
  const tgwResp = await ctx.provider.ec2.send(new DescribeTransitGatewaysCommand(tgwInput));
  const tgws = tgwResp.TransitGateways ?? [];
  if (tgws.length === 0) throw noDataError("transit gateways", "this account/region");

  const sections: string[] = [];
  sections.push(`## Transit Gateway Topology (${tgws.length} TGWs)`);

  for (const tgw of tgws) {
    const id = sanitizeForOutput(tgw.TransitGatewayId ?? "unknown");
    const state = sanitizeForOutput(tgw.State ?? "unknown");
    const ownerId = sanitizeForOutput(tgw.OwnerId ?? "");
    const description = sanitizeForOutput(tgw.Description ?? "");
    const asnStr = tgw.Options?.AmazonSideAsn != null ? String(tgw.Options.AmazonSideAsn) : "n/a";

    sections.push("");
    sections.push(`### ${id}`);
    sections.push(`State: ${state} | Owner: ${ownerId}`);
    if (description) sections.push(`Description: ${description}`);
    sections.push(`ASN: ${asnStr} | Auto-accept: ${tgw.Options?.AutoAcceptSharedAttachments ?? "n/a"} | DNS: ${tgw.Options?.DnsSupport ?? "n/a"}`);

    // Fetch attachments for this TGW
    const attResp = await ctx.provider.ec2.send(
      new DescribeTransitGatewayAttachmentsCommand({
        Filters: [{ Name: "transit-gateway-id", Values: [tgw.TransitGatewayId!] }],
      }),
    );
    const attachments = attResp.TransitGatewayAttachments ?? [];
    sections.push(`Attachments (${attachments.length}):`);

    for (const att of attachments) {
      const attId = sanitizeForOutput(att.TransitGatewayAttachmentId ?? "");
      const attType = sanitizeForOutput(att.ResourceType ?? "unknown");
      const attState = sanitizeForOutput(att.State ?? "unknown");
      const resourceId = sanitizeForOutput(att.ResourceId ?? "");
      sections.push(`  ${attId}: ${attType} -> ${resourceId} (${attState})`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, tgws.length, tgws.length, 0);
  const hints = ["Use tl_vpn_connection_health to inspect VPN tunnels attached to this TGW"];
  return { content: trimmed, hints, pagination };
};
