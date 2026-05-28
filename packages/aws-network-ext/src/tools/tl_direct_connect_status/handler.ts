import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkExtProvider } from "../../adapter/client.js";
import type { DirectConnectStatusParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  DescribeConnectionsCommand,
  DescribeVirtualInterfacesCommand,
} from "@aws-sdk/client-direct-connect";

export const directConnectStatusHandler = async (
  rawParams: DirectConnectStatusParams,
  ctx: ToolContext<AwsNetworkExtProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DirectConnectStatusParams;

  const connInput = params.connection_id
    ? { connectionId: params.connection_id }
    : {};
  const connResp = await ctx.provider.directconnect.send(new DescribeConnectionsCommand(connInput));
  const connections = connResp.connections ?? [];
  if (connections.length === 0) throw noDataError("Direct Connect connections", "this account/region");

  const sections: string[] = [];
  sections.push(`## Direct Connect Status (${connections.length} connections)`);

  for (const conn of connections) {
    const id = sanitizeForOutput(conn.connectionId ?? "unknown");
    const name = sanitizeForOutput(conn.connectionName ?? "unnamed");
    const state = sanitizeForOutput(conn.connectionState ?? "unknown");
    const bandwidth = sanitizeForOutput(conn.bandwidth ?? "unknown");
    const location = sanitizeForOutput(conn.location ?? "unknown");
    const vlan = conn.vlan != null ? String(conn.vlan) : "n/a";
    const partnerName = sanitizeForOutput(conn.partnerName ?? "none");
    const region = sanitizeForOutput(conn.region ?? "");

    sections.push("");
    sections.push(`### ${name} (${id})`);
    sections.push(`State: ${state} | Bandwidth: ${bandwidth} | Location: ${location}`);
    sections.push(`VLAN: ${vlan} | Partner: ${partnerName} | Region: ${region}`);

    // Fetch virtual interfaces for this connection
    const vifResp = await ctx.provider.directconnect.send(
      new DescribeVirtualInterfacesCommand({ connectionId: conn.connectionId }),
    );
    const vifs = vifResp.virtualInterfaces ?? [];
    sections.push(`Virtual Interfaces (${vifs.length}):`);

    for (const vif of vifs) {
      const vifId = sanitizeForOutput(vif.virtualInterfaceId ?? "");
      const vifName = sanitizeForOutput(vif.virtualInterfaceName ?? "");
      const vifState = sanitizeForOutput(vif.virtualInterfaceState ?? "unknown");
      const vifType = sanitizeForOutput(vif.virtualInterfaceType ?? "");
      const vifVlan = vif.vlan != null ? String(vif.vlan) : "n/a";
      const bgpAsn = vif.asn != null ? String(vif.asn) : "n/a";
      sections.push(`  ${vifId} (${vifName}): ${vifType} ${vifState} VLAN:${vifVlan} ASN:${bgpAsn}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, connections.length, connections.length, 0);
  const hints = ["Use tl_transit_gateway_topology to see TGW attachments for these connections"];
  return { content: trimmed, hints, pagination };
};
