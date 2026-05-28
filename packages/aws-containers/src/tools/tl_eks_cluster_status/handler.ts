import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import type { EksClusterStatusParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DescribeClusterCommand,
  ListNodegroupsCommand,
  DescribeNodegroupCommand,
  ListAddonsCommand,
  DescribeAddonCommand,
  ListUpdatesCommand,
} from "@aws-sdk/client-eks";

export const eksClusterStatusHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<AwsContainersProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "cluster");
  const params = rawParams as unknown as EksClusterStatusParams;
  const cluster = params.cluster;

  // Fetch cluster + nodegroups + addons + updates in parallel
  const [rCluster, rNodegroups, rAddons, rUpdates] = await Promise.allSettled([
    ctx.provider.eks.send(new DescribeClusterCommand({ name: cluster })),
    ctx.provider.eks.send(new ListNodegroupsCommand({ clusterName: cluster, maxResults: 50 })),
    ctx.provider.eks.send(new ListAddonsCommand({ clusterName: cluster, maxResults: 50 })),
    ctx.provider.eks.send(new ListUpdatesCommand({ name: cluster, maxResults: 10 })),
  ]);

  if (rCluster.status === "rejected") {
    const err = rCluster.reason as Error;
    if (err.name === "ResourceNotFoundException") {
      throw noDataError(cluster, "EKS clusters");
    }
    throw err;
  }

  const clusterData = rCluster.value.cluster;
  if (!clusterData) {
    throw noDataError(cluster, "EKS clusters");
  }

  const sections: string[] = [];
  const safeName = sanitizeForOutput(clusterData.name ?? cluster);
  sections.push(`## EKS Cluster: ${safeName}`);
  sections.push(`Status: ${sanitizeForOutput(clusterData.status ?? "unknown")} | Version: ${sanitizeForOutput(clusterData.version ?? "unknown")}`);
  sections.push(`Platform: ${sanitizeForOutput(clusterData.platformVersion ?? "unknown")}`);
  sections.push(`Endpoint: ${sanitizeForOutput(clusterData.endpoint ?? "N/A")}`);

  // VPC config
  const vpc = clusterData.resourcesVpcConfig;
  if (vpc) {
    sections.push("");
    sections.push("## Network");
    sections.push(`VPC: ${sanitizeForOutput(vpc.vpcId ?? "")}`);
    sections.push(`Subnets: ${(vpc.subnetIds ?? []).length} | Security Groups: ${(vpc.securityGroupIds ?? []).length}`);
    sections.push(`Public Access: ${vpc.endpointPublicAccess ? "YES" : "NO"} | Private Access: ${vpc.endpointPrivateAccess ? "YES" : "NO"}`);
    const publicCidrs = vpc.publicAccessCidrs ?? [];
    if (publicCidrs.length > 0 && vpc.endpointPublicAccess) {
      sections.push(`Public CIDRs: ${publicCidrs.map(c => sanitizeForOutput(c)).join(", ")}`);
    }
  }

  // Encryption
  const encConfigs = clusterData.encryptionConfig ?? [];
  if (encConfigs.length > 0) {
    sections.push("");
    sections.push("## Encryption");
    for (const ec of encConfigs) {
      const resources = (ec.resources ?? []).join(", ");
      sections.push(`  Resources: ${sanitizeForOutput(resources)} | KMS: ${sanitizeForOutput(ec.provider?.keyArn ?? "N/A")}`);
    }
  }

  // Logging
  const logging = clusterData.logging?.clusterLogging ?? [];
  const enabledLogs = logging.filter(l => l.enabled).flatMap(l => l.types ?? []);
  const disabledLogs = logging.filter(l => !l.enabled).flatMap(l => l.types ?? []);
  sections.push("");
  sections.push("## Logging");
  sections.push(`Enabled: ${enabledLogs.length > 0 ? enabledLogs.join(", ") : "none"}`);
  if (disabledLogs.length > 0) {
    sections.push(`Disabled: ${disabledLogs.join(", ")}`);
  }

  // Nodegroups
  const nodegroupNames = rNodegroups.status === "fulfilled" ? (rNodegroups.value.nodegroups ?? []) : [];
  if (nodegroupNames.length > 0) {
    sections.push("");
    sections.push(`## Nodegroups (${nodegroupNames.length})`);

    const ngResults = await Promise.allSettled(
      nodegroupNames.slice(0, 10).map(ng =>
        ctx.provider.eks.send(new DescribeNodegroupCommand({ clusterName: cluster, nodegroupName: ng }))
      )
    );

    for (const r of ngResults) {
      if (r.status !== "fulfilled") continue;
      const ng = r.value.nodegroup;
      if (!ng) continue;
      const name = sanitizeForOutput(ng.nodegroupName ?? "");
      const status = sanitizeForOutput(ng.status ?? "");
      const amiType = sanitizeForOutput(ng.amiType ?? "");
      const instanceTypes = (ng.instanceTypes ?? []).join(", ");
      const scaling = ng.scalingConfig;
      const desired = scaling?.desiredSize ?? 0;
      const min = scaling?.minSize ?? 0;
      const max = scaling?.maxSize ?? 0;

      sections.push(`  ${name} (${status}): ${amiType} [${sanitizeForOutput(instanceTypes)}]`);
      sections.push(`    Scaling: ${desired} desired (${min}-${max}) | Capacity: ${sanitizeForOutput(ng.capacityType ?? "ON_DEMAND")}`);
    }
  } else {
    sections.push("");
    sections.push("## Nodegroups: none (may be using self-managed nodes or Fargate)");
  }

  // Addons
  const addonNames = rAddons.status === "fulfilled" ? (rAddons.value.addons ?? []) : [];
  if (addonNames.length > 0) {
    sections.push("");
    sections.push(`## Addons (${addonNames.length})`);

    const addonResults = await Promise.allSettled(
      addonNames.slice(0, 20).map(a =>
        ctx.provider.eks.send(new DescribeAddonCommand({ clusterName: cluster, addonName: a }))
      )
    );

    for (const r of addonResults) {
      if (r.status !== "fulfilled") continue;
      const addon = r.value.addon;
      if (!addon) continue;
      const name = sanitizeForOutput(addon.addonName ?? "");
      const version = sanitizeForOutput(addon.addonVersion ?? "");
      const status = sanitizeForOutput(addon.status ?? "");
      sections.push(`  ${name}: ${version} (${status})`);
    }
  }

  // Recent updates
  const updateIds = rUpdates.status === "fulfilled" ? (rUpdates.value.updateIds ?? []) : [];
  if (updateIds.length > 0) {
    sections.push("");
    sections.push(`## Recent Updates (${updateIds.length})`);
    sections.push(`Latest IDs: ${updateIds.slice(0, 5).map(u => sanitizeForOutput(u)).join(", ")}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const publicOpen = vpc?.endpointPublicAccess && (vpc.publicAccessCidrs ?? []).includes("0.0.0.0/0");

  const hints: string[] = [
    "Use tl_eks_nodegroup_health for detailed nodegroup inspection",
    "Use tl_eks_addon_inventory to check addon version compatibility",
    ...(publicOpen ? ["WARNING: EKS endpoint is publicly accessible from 0.0.0.0/0 — consider restricting"] : []),
    ...(enabledLogs.length === 0 ? ["No cluster logging enabled — enable audit, api, and authenticator logs"] : []),
    ...(encConfigs.length === 0 ? ["No encryption config found — consider enabling envelope encryption for secrets"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
