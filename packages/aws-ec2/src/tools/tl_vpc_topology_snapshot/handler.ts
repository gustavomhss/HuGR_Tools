import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { VpcTopologySnapshotParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  DescribeVpcsCommand,
  DescribeSubnetsCommand,
  DescribeRouteTablesCommand,
  DescribeInternetGatewaysCommand,
  DescribeNatGatewaysCommand,
  type Filter,
} from "@aws-sdk/client-ec2";

export const vpcTopologySnapshotHandler = async (
  rawParams: VpcTopologySnapshotParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const vpcFilters: Filter[] = params.vpc_id
    ? [{ Name: "vpc-id", Values: [params.vpc_id] }]
    : [];

  const [rVpcs, rSubnets, rRts, rIgws, rNgws] = await Promise.allSettled([
    ctx.provider.ec2.send(new DescribeVpcsCommand({
      VpcIds: params.vpc_id ? [params.vpc_id] : undefined,
    })),
    ctx.provider.ec2.send(new DescribeSubnetsCommand({
      Filters: vpcFilters.length > 0 ? vpcFilters : undefined,
    })),
    ctx.provider.ec2.send(new DescribeRouteTablesCommand({
      Filters: vpcFilters.length > 0 ? vpcFilters : undefined,
    })),
    ctx.provider.ec2.send(new DescribeInternetGatewaysCommand({
      Filters: params.vpc_id
        ? [{ Name: "attachment.vpc-id", Values: [params.vpc_id] }]
        : undefined,
    })),
    ctx.provider.ec2.send(new DescribeNatGatewaysCommand({
      Filter: params.vpc_id
        ? [{ Name: "vpc-id", Values: [params.vpc_id] }]
        : undefined,
    })),
  ]);

  if (rVpcs.status === "rejected") {
    const err = rVpcs.reason as Error;
    if (err.message?.includes("InvalidVpcID") || err.message?.includes("does not exist")) {
      throw noDataError(params.vpc_id ?? "VPCs", "EC2");
    }
    throw err;
  }

  const vpcs = rVpcs.value.Vpcs ?? [];
  if (vpcs.length === 0) {
    throw noDataError("VPCs", "this account/region");
  }

  const subnets = rSubnets.status === "fulfilled" ? (rSubnets.value.Subnets ?? []) : [];
  const routeTables = rRts.status === "fulfilled" ? (rRts.value.RouteTables ?? []) : [];
  const igws = rIgws.status === "fulfilled" ? (rIgws.value.InternetGateways ?? []) : [];
  const ngws = rNgws.status === "fulfilled" ? (rNgws.value.NatGateways ?? []) : [];

  const sections: string[] = [];
  sections.push(`## VPC Topology (${vpcs.length} VPC${vpcs.length > 1 ? "s" : ""})`);
  sections.push("");

  for (const vpc of vpcs) {
    const vpcId = vpc.VpcId ?? "";
    const nameTag = vpc.Tags?.find(t => t.Key === "Name");
    const vpcName = nameTag?.Value ?? vpcId;
    const cidr = vpc.CidrBlock ?? "";
    const isDefault = vpc.IsDefault ? " (default)" : "";

    sections.push(`### ${sanitizeForOutput(vpcName)}${isDefault}`);
    sections.push(`ID: ${sanitizeForOutput(vpcId)} | CIDR: ${sanitizeForOutput(cidr)} | State: ${sanitizeForOutput(vpc.State ?? "")}`);

    // Subnets for this VPC
    const vpcSubnets = subnets.filter(s => s.VpcId === vpcId);
    sections.push(`\nSubnets (${vpcSubnets.length}):`);
    for (const sub of vpcSubnets) {
      const subName = sub.Tags?.find(t => t.Key === "Name")?.Value ?? sub.SubnetId;
      const pub = sub.MapPublicIpOnLaunch ? "public" : "private";
      const avail = sub.AvailableIpAddressCount ?? 0;
      sections.push(`  ${sanitizeForOutput(subName ?? "")} | ${sanitizeForOutput(sub.CidrBlock ?? "")} | ${sanitizeForOutput(sub.AvailabilityZone ?? "")} | ${pub} | ${avail} IPs free`);
    }

    // Route tables for this VPC
    const vpcRts = routeTables.filter(rt => rt.VpcId === vpcId);
    sections.push(`\nRoute Tables (${vpcRts.length}):`);
    for (const rt of vpcRts) {
      const rtName = rt.Tags?.find(t => t.Key === "Name")?.Value ?? rt.RouteTableId;
      const isMain = rt.Associations?.some(a => a.Main) ? " (main)" : "";
      const assocCount = rt.Associations?.filter(a => a.SubnetId).length ?? 0;
      sections.push(`  ${sanitizeForOutput(rtName ?? "")}${isMain} | ${assocCount} subnet assoc`);

      // Key routes
      for (const route of rt.Routes ?? []) {
        if (route.GatewayId?.startsWith("igw-")) {
          sections.push(`    ${sanitizeForOutput(route.DestinationCidrBlock ?? "")} -> IGW ${sanitizeForOutput(route.GatewayId)}`);
        } else if (route.NatGatewayId) {
          sections.push(`    ${sanitizeForOutput(route.DestinationCidrBlock ?? "")} -> NAT ${sanitizeForOutput(route.NatGatewayId)}`);
        }
      }
    }

    // Internet gateways
    const vpcIgws = igws.filter(igw =>
      igw.Attachments?.some(a => a.VpcId === vpcId),
    );
    if (vpcIgws.length > 0) {
      sections.push(`\nInternet Gateways: ${vpcIgws.map(igw => sanitizeForOutput(igw.InternetGatewayId ?? "")).join(", ")}`);
    } else {
      sections.push("\nInternet Gateways: none (isolated VPC)");
    }

    // NAT gateways
    const vpcNgws = ngws.filter(n => n.VpcId === vpcId);
    if (vpcNgws.length > 0) {
      sections.push(`NAT Gateways (${vpcNgws.length}):`);
      for (const ngw of vpcNgws) {
        sections.push(`  ${sanitizeForOutput(ngw.NatGatewayId ?? "")} | ${sanitizeForOutput(ngw.State ?? "")} | ${sanitizeForOutput(ngw.SubnetId ?? "")}`);
      }
    }

    sections.push("");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, vpcs.length, vpcs.length, 0);

  const hints: string[] = [
    "Use tl_security_group_audit to check security rules in this VPC",
    "Use tl_route_table_analysis for detailed route table inspection",
    "Use tl_subnet_capacity_overview for IP address capacity planning",
    ...(igws.length === 0 ? ["No internet gateways found — this VPC has no internet access"] : []),
  ];

  return { content: trimmed, hints };
};
