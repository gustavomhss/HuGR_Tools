import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import type { EksNodegroupHealthParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListNodegroupsCommand,
  DescribeNodegroupCommand,
} from "@aws-sdk/client-eks";

export const eksNodegroupHealthHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<AwsContainersProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "cluster");
  const params = rawParams as unknown as EksNodegroupHealthParams;
  const cluster = params.cluster;

  // Get nodegroup names
  let ngNames: string[];
  if (params.nodegroup) {
    ngNames = [params.nodegroup];
  } else {
    const listResp = await ctx.provider.eks.send(new ListNodegroupsCommand({ clusterName: cluster, maxResults: 50 }));
    ngNames = listResp.nodegroups ?? [];
  }

  if (ngNames.length === 0) {
    throw noDataError("nodegroups", `EKS cluster '${cluster}'`);
  }

  // Describe all nodegroups
  const descResults = await Promise.allSettled(
    ngNames.map(ng => ctx.provider.eks.send(new DescribeNodegroupCommand({ clusterName: cluster, nodegroupName: ng })))
  );

  const nodegroups = descResults
    .filter((r): r is PromiseFulfilledResult<any> => r.status === "fulfilled")
    .map(r => r.value.nodegroup)
    .filter(Boolean);

  if (nodegroups.length === 0) {
    throw noDataError("nodegroups", `EKS cluster '${cluster}'`);
  }

  const sections: string[] = [];
  sections.push(`## EKS Nodegroups — ${sanitizeForOutput(cluster)} (${nodegroups.length})`);
  sections.push("");

  // Summary table
  const headers = ["Name", "Status", "Desired", "Min-Max", "AMI", "InstanceTypes", "Capacity", "Issues"];
  const rows = nodegroups.map((ng: any) => ({
    Name: sanitizeForOutput(ng.nodegroupName ?? ""),
    Status: sanitizeForOutput(ng.status ?? ""),
    Desired: `${ng.scalingConfig?.desiredSize ?? 0}`,
    "Min-Max": `${ng.scalingConfig?.minSize ?? 0}-${ng.scalingConfig?.maxSize ?? 0}`,
    AMI: sanitizeForOutput(ng.amiType ?? ""),
    InstanceTypes: (ng.instanceTypes ?? []).join(", "),
    Capacity: sanitizeForOutput(ng.capacityType ?? "ON_DEMAND"),
    Issues: `${(ng.health?.issues ?? []).length}`,
  }));
  sections.push(formatCSV(headers, rows));

  // Detailed health per nodegroup
  let totalIssues = 0;
  for (const ng of nodegroups) {
    const issues = ng.health?.issues ?? [];
    if (issues.length === 0) continue;

    totalIssues += issues.length;
    const name = sanitizeForOutput(ng.nodegroupName ?? "");
    sections.push("");
    sections.push(`## Health Issues — ${name}`);
    for (const issue of issues) {
      const code = sanitizeForOutput(issue.code ?? "UNKNOWN");
      const message = sanitizeForOutput(issue.message ?? "");
      const resourceIds = (issue.resourceIds ?? []).map((r: string) => sanitizeForOutput(r)).join(", ");
      sections.push(`  ${code}: ${message}`);
      if (resourceIds) {
        sections.push(`    Resources: ${resourceIds}`);
      }
    }
  }

  // Scaling analysis
  sections.push("");
  sections.push("## Scaling Analysis");
  for (const ng of nodegroups) {
    const name = sanitizeForOutput(ng.nodegroupName ?? "");
    const scaling = ng.scalingConfig;
    if (!scaling) continue;
    const desired = scaling.desiredSize ?? 0;
    const min = scaling.minSize ?? 0;
    const max = scaling.maxSize ?? 0;
    const atMax = desired >= max;
    const atMin = desired <= min;
    sections.push(`  ${name}: ${desired}/${max} (${atMax ? "AT CAPACITY" : atMin ? "AT MINIMUM" : "OK"})`);
  }

  // Update config
  sections.push("");
  sections.push("## Update Config");
  for (const ng of nodegroups) {
    const name = sanitizeForOutput(ng.nodegroupName ?? "");
    const uc = ng.updateConfig;
    if (!uc) {
      sections.push(`  ${name}: no update config`);
      continue;
    }
    if (uc.maxUnavailable !== undefined) {
      sections.push(`  ${name}: maxUnavailable=${uc.maxUnavailable}`);
    } else if (uc.maxUnavailablePercentage !== undefined) {
      sections.push(`  ${name}: maxUnavailable=${uc.maxUnavailablePercentage}%`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, nodegroups.length, nodegroups.length, 0);

  const atCapacity = nodegroups.some((ng: any) => {
    const s = ng.scalingConfig;
    return s && (s.desiredSize ?? 0) >= (s.maxSize ?? 0);
  });

  const hints: string[] = [
    "Use tl_eks_cluster_status for full cluster overview",
    "Use tl_eks_update_history to check recent update status",
    ...(totalIssues > 0 ? [`WARNING: ${totalIssues} health issue(s) detected across nodegroups`] : []),
    ...(atCapacity ? ["WARNING: One or more nodegroups at max capacity — consider increasing maxSize"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
