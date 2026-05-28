import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import type { EmrInstanceFleetStatusParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListInstanceFleetsCommand,
  DescribeClusterCommand,
} from "@aws-sdk/client-emr";

export const emrInstanceFleetStatusHandler = async (rawParams: EmrInstanceFleetStatusParams, ctx: ToolContext<AwsDataProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "cluster_id");
  const params = rawParams;

  // Fetch cluster info and instance fleets in parallel
  const [rCluster, rFleets] = await Promise.allSettled([
    ctx.provider.emr.send(new DescribeClusterCommand({ ClusterId: params.cluster_id })),
    ctx.provider.emr.send(new ListInstanceFleetsCommand({ ClusterId: params.cluster_id })),
  ]);

  if (rFleets.status === "rejected") {
    const err = rFleets.reason as Error;
    if (err.name === "InvalidRequestException" || err.message?.includes("not valid") || err.message?.includes("instance groups")) {
      throw noDataError(params.cluster_id, "EMR clusters with instance fleets");
    }
    throw err;
  }

  const fleets = rFleets.value.InstanceFleets ?? [];

  if (fleets.length === 0) {
    throw noDataError("instance fleets", `cluster=${params.cluster_id}`);
  }

  const sections: string[] = [];

  // Cluster info
  if (rCluster.status === "fulfilled" && rCluster.value.Cluster) {
    const cluster = rCluster.value.Cluster;
    sections.push(`## Cluster: ${sanitizeForOutput(cluster.Name ?? params.cluster_id)}`);
    sections.push(`Release: ${sanitizeForOutput(cluster.ReleaseLabel ?? "N/A")} | State: ${sanitizeForOutput(cluster.Status?.State ?? "UNKNOWN")} | Collection: ${sanitizeForOutput(cluster.InstanceCollectionType ?? "N/A")}`);
  } else {
    sections.push(`## Cluster: ${sanitizeForOutput(params.cluster_id)}`);
  }
  sections.push("");

  sections.push(`## Instance Fleets (${fleets.length})`);
  sections.push("");

  const headers = ["FleetId", "Type", "State", "TargetOD", "TargetSpot", "ProvOD", "ProvSpot", "InstanceTypes"];
  const rows = fleets.map(f => {
    const types = f.InstanceTypeSpecifications?.map(t => t.InstanceType ?? "").join(", ") ?? "N/A";
    const shortTypes = types.length > 40 ? types.slice(0, 37) + "..." : types;

    return {
      FleetId: sanitizeForOutput((f.Id ?? "").slice(0, 15)),
      Type: sanitizeForOutput(f.InstanceFleetType ?? "N/A"),
      State: sanitizeForOutput(f.Status?.State ?? "UNKNOWN"),
      TargetOD: String(f.TargetOnDemandCapacity ?? 0),
      TargetSpot: String(f.TargetSpotCapacity ?? 0),
      ProvOD: String(f.ProvisionedOnDemandCapacity ?? 0),
      ProvSpot: String(f.ProvisionedSpotCapacity ?? 0),
      InstanceTypes: sanitizeForOutput(shortTypes),
    };
  });

  sections.push(formatCSV(headers, rows));

  // Capacity warnings
  const underProvisioned = fleets.filter(f => {
    const targetOD = f.TargetOnDemandCapacity ?? 0;
    const targetSpot = f.TargetSpotCapacity ?? 0;
    const provOD = f.ProvisionedOnDemandCapacity ?? 0;
    const provSpot = f.ProvisionedSpotCapacity ?? 0;
    return (targetOD + targetSpot) > (provOD + provSpot);
  });

  if (underProvisioned.length > 0) {
    sections.push("");
    sections.push(`WARNING: ${underProvisioned.length} fleet(s) are under-provisioned — target capacity exceeds provisioned`);
  }

  const spotHeavy = fleets.filter(f => {
    const targetSpot = f.TargetSpotCapacity ?? 0;
    const targetOD = f.TargetOnDemandCapacity ?? 0;
    return targetSpot > 0 && targetSpot > targetOD * 3;
  });

  if (spotHeavy.length > 0) {
    sections.push(`NOTE: ${spotHeavy.length} fleet(s) are heavily spot-reliant — risk of interruption`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, fleets.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_emr_cluster_health for a broader cluster overview",
    "Use tl_emr_step_failure_triage to check for step failures",
    ...(underProvisioned.length > 0 ? ["Under-provisioned fleets may cause job slowdowns — check Spot capacity availability"] : []),
    ...(spotHeavy.length > 0 ? ["Consider a mix of on-demand and spot instances for critical workloads"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
