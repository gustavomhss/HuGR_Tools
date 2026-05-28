import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkExtProvider } from "../../adapter/client.js";
import type { GlobalAcceleratorHealthParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListAcceleratorsCommand,
  DescribeAcceleratorCommand,
  ListListenersCommand,
  ListEndpointGroupsCommand,
} from "@aws-sdk/client-global-accelerator";

export const globalAcceleratorHealthHandler = async (
  params: GlobalAcceleratorHealthParams,
  ctx: ToolContext<AwsNetworkExtProvider>,
): Promise<ToolResult> => {
  let accelerators: Array<{
    AcceleratorArn?: string;
    Name?: string;
    Status?: string;
    Enabled?: boolean;
    IpAddressType?: string;
    IpSets?: Array<{ IpAddresses?: string[]; IpFamily?: string }>;
    DnsName?: string;
  }>;

  if (params.accelerator_arn) {
    const resp = await ctx.provider.globalaccelerator.send(
      new DescribeAcceleratorCommand({ AcceleratorArn: params.accelerator_arn }),
    );
    accelerators = resp.Accelerator ? [resp.Accelerator] : [];
  } else {
    const resp = await ctx.provider.globalaccelerator.send(new ListAcceleratorsCommand({}));
    accelerators = resp.Accelerators ?? [];
  }

  if (accelerators.length === 0) throw noDataError("Global Accelerators", "this account");

  const sections: string[] = [];
  sections.push(`## Global Accelerator Health (${accelerators.length} accelerators)`);

  for (const acc of accelerators) {
    const name = sanitizeForOutput(acc.Name ?? "unknown");
    const status = sanitizeForOutput(acc.Status ?? "unknown");
    const enabled = acc.Enabled ? "enabled" : "disabled";
    const dns = sanitizeForOutput(acc.DnsName ?? "");
    const ips = (acc.IpSets ?? []).flatMap(s => s.IpAddresses ?? []).join(", ");

    sections.push("");
    sections.push(`### ${name}`);
    sections.push(`Status: ${status} | ${enabled}`);
    if (dns) sections.push(`DNS: ${dns}`);
    if (ips) sections.push(`IPs: ${ips}`);

    // Fetch listeners
    const listenersResp = await ctx.provider.globalaccelerator.send(
      new ListListenersCommand({ AcceleratorArn: acc.AcceleratorArn }),
    );
    const listeners = listenersResp.Listeners ?? [];
    sections.push(`Listeners (${listeners.length}):`);

    for (const listener of listeners) {
      const protocol = sanitizeForOutput(listener.Protocol ?? "");
      const portRanges = (listener.PortRanges ?? [])
        .map(r => `${r.FromPort ?? 0}-${r.ToPort ?? 0}`)
        .join(", ");
      sections.push(`  ${protocol} [${portRanges}]`);

      // Fetch endpoint groups for this listener
      const egResp = await ctx.provider.globalaccelerator.send(
        new ListEndpointGroupsCommand({ ListenerArn: listener.ListenerArn }),
      );
      const groups = egResp.EndpointGroups ?? [];

      for (const eg of groups) {
        const region = sanitizeForOutput(eg.EndpointGroupRegion ?? "");
        const healthPct = eg.TrafficDialPercentage != null ? String(eg.TrafficDialPercentage) : "100";
        const epCount = (eg.EndpointDescriptions ?? []).length;
        sections.push(`    Region: ${region} | Traffic: ${healthPct}% | Endpoints: ${epCount}`);

        for (const ep of eg.EndpointDescriptions ?? []) {
          const epId = sanitizeForOutput(ep.EndpointId ?? "");
          const epHealth = sanitizeForOutput(ep.HealthState ?? "unknown");
          const weight = ep.Weight != null ? String(ep.Weight) : "n/a";
          sections.push(`      ${epId}: ${epHealth} (weight: ${weight})`);
        }
      }
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, accelerators.length, accelerators.length, 0);
  const hints = ["Use tl_vpc_endpoint_audit to check VPC endpoint connectivity for backend services"];
  return { content: trimmed, hints, pagination };
};
