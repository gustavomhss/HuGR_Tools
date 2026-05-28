import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkExtProvider } from "../../adapter/client.js";
import type { VpnConnectionHealthParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeVpnConnectionsCommand } from "@aws-sdk/client-ec2";

export const vpnConnectionHealthHandler = async (
  params: VpnConnectionHealthParams,
  ctx: ToolContext<AwsNetworkExtProvider>,
): Promise<ToolResult> => {
  const vpnInput = params.vpn_connection_id
    ? { VpnConnectionIds: [params.vpn_connection_id] }
    : {};
  const vpnResp = await ctx.provider.ec2.send(new DescribeVpnConnectionsCommand(vpnInput));
  const vpns = vpnResp.VpnConnections ?? [];
  if (vpns.length === 0) throw noDataError("VPN connections", "this account/region");

  const sections: string[] = [];
  sections.push(`## VPN Connection Health (${vpns.length} connections)`);

  for (const vpn of vpns) {
    const id = sanitizeForOutput(vpn.VpnConnectionId ?? "unknown");
    const state = sanitizeForOutput(vpn.State ?? "unknown");
    const vpnType = sanitizeForOutput(vpn.Type ?? "unknown");
    const vgwId = sanitizeForOutput(vpn.VpnGatewayId ?? "none");
    const tgwId = sanitizeForOutput(vpn.TransitGatewayId ?? "none");
    const cgwId = sanitizeForOutput(vpn.CustomerGatewayId ?? "none");
    const category = sanitizeForOutput(vpn.Category ?? "");

    sections.push("");
    sections.push(`### ${id} (${vpnType})`);
    sections.push(`State: ${state} | Category: ${category}`);
    sections.push(`VGW: ${vgwId} | TGW: ${tgwId} | CGW: ${cgwId}`);

    // Tunnel telemetry
    const tunnels = vpn.VgwTelemetry ?? [];
    sections.push(`Tunnels (${tunnels.length}):`);
    for (const tunnel of tunnels) {
      const outsideIp = sanitizeForOutput(tunnel.OutsideIpAddress ?? "");
      const tunnelState = sanitizeForOutput(tunnel.Status ?? "unknown");
      const statusMsg = sanitizeForOutput(tunnel.StatusMessage ?? "");
      const acceptedRoutes = tunnel.AcceptedRouteCount ?? 0;
      sections.push(`  ${outsideIp}: ${tunnelState} (routes: ${acceptedRoutes}) ${statusMsg}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, vpns.length, vpns.length, 0);
  const hints = ["Use tl_transit_gateway_topology to see the TGW this VPN is attached to"];
  return { content: trimmed, hints, pagination };
};
