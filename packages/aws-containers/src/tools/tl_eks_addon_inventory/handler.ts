import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import type { EksAddonInventoryParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListAddonsCommand,
  DescribeAddonCommand,
} from "@aws-sdk/client-eks";

export const eksAddonInventoryHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<AwsContainersProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "cluster");
  const params = rawParams as unknown as EksAddonInventoryParams;
  const cluster = params.cluster;

  const listResp = await ctx.provider.eks.send(new ListAddonsCommand({ clusterName: cluster, maxResults: 50 }));
  const addonNames = listResp.addons ?? [];

  if (addonNames.length === 0) {
    throw noDataError("addons", `EKS cluster '${cluster}'`);
  }

  // Describe all addons
  const descResults = await Promise.allSettled(
    addonNames.map(a => ctx.provider.eks.send(new DescribeAddonCommand({ clusterName: cluster, addonName: a })))
  );

  const addons = descResults
    .filter((r): r is PromiseFulfilledResult<any> => r.status === "fulfilled")
    .map(r => r.value.addon)
    .filter(Boolean);

  if (addons.length === 0) {
    throw noDataError("addons", `EKS cluster '${cluster}'`);
  }

  const sections: string[] = [];
  sections.push(`## EKS Addons — ${sanitizeForOutput(cluster)} (${addons.length})`);
  sections.push("");

  const headers = ["Addon", "Version", "Status", "Health", "ConfigConflict"];
  const rows = addons.map((a: any) => {
    const healthIssues = a.health?.issues ?? [];
    const healthStatus = healthIssues.length > 0 ? "DEGRADED" : "OK";
    const conflicts = a.configurationConflicts ?? [];
    return {
      Addon: sanitizeForOutput(a.addonName ?? ""),
      Version: sanitizeForOutput(a.addonVersion ?? ""),
      Status: sanitizeForOutput(a.status ?? ""),
      Health: healthStatus,
      ConfigConflict: conflicts.length > 0 ? `${conflicts.length} conflicts` : "none",
    };
  });
  sections.push(formatCSV(headers, rows));

  // Health details
  const unhealthyAddons = addons.filter((a: any) => (a.health?.issues ?? []).length > 0);
  if (unhealthyAddons.length > 0) {
    sections.push("");
    sections.push("## Addon Health Issues");
    for (const a of unhealthyAddons) {
      const name = sanitizeForOutput(a.addonName ?? "");
      for (const issue of (a.health?.issues ?? [])) {
        const code = sanitizeForOutput(issue.code ?? "");
        const message = sanitizeForOutput(issue.message ?? "");
        sections.push(`  ${name}: ${code} — ${message}`);
      }
    }
  }

  // Configuration details
  sections.push("");
  sections.push("## Configuration Details");
  for (const a of addons) {
    const name = sanitizeForOutput(a.addonName ?? "");
    const serviceAccount = sanitizeForOutput(a.serviceAccountRoleArn ?? "none");
    sections.push(`  ${name}: SA Role=${serviceAccount}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, addons.length, addons.length, 0);

  const degraded = addons.filter((a: any) => a.status !== "ACTIVE");

  const hints: string[] = [
    "Use tl_eks_cluster_status for full cluster overview",
    ...(degraded.length > 0 ? [`WARNING: ${degraded.length} addon(s) not in ACTIVE status`] : []),
    ...(unhealthyAddons.length > 0 ? [`WARNING: ${unhealthyAddons.length} addon(s) with health issues`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
