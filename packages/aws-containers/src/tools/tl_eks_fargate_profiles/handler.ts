import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import type { EksFargateProfilesParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListFargateProfilesCommand,
  DescribeFargateProfileCommand,
} from "@aws-sdk/client-eks";

export const eksFargateProfilesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<AwsContainersProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "cluster");
  const params = rawParams as unknown as EksFargateProfilesParams;
  const cluster = params.cluster;

  const listResp = await ctx.provider.eks.send(new ListFargateProfilesCommand({ clusterName: cluster, maxResults: 50 }));
  const profileNames = listResp.fargateProfileNames ?? [];

  if (profileNames.length === 0) {
    throw noDataError("Fargate profiles", `EKS cluster '${cluster}'`);
  }

  const descResults = await Promise.allSettled(
    profileNames.map(fp => ctx.provider.eks.send(new DescribeFargateProfileCommand({ clusterName: cluster, fargateProfileName: fp })))
  );

  const profiles = descResults
    .filter((r): r is PromiseFulfilledResult<any> => r.status === "fulfilled")
    .map(r => r.value.fargateProfile)
    .filter(Boolean);

  if (profiles.length === 0) {
    throw noDataError("Fargate profiles", `EKS cluster '${cluster}'`);
  }

  const sections: string[] = [];
  sections.push(`## EKS Fargate Profiles — ${sanitizeForOutput(cluster)} (${profiles.length})`);
  sections.push("");

  const headers = ["Profile", "Status", "Subnets", "Selectors"];
  const rows = profiles.map((fp: any) => ({
    Profile: sanitizeForOutput(fp.fargateProfileName ?? ""),
    Status: sanitizeForOutput(fp.status ?? ""),
    Subnets: `${(fp.subnets ?? []).length}`,
    Selectors: `${(fp.selectors ?? []).length}`,
  }));
  sections.push(formatCSV(headers, rows));

  // Selector details
  sections.push("");
  sections.push("## Selectors");
  for (const fp of profiles) {
    const name = sanitizeForOutput(fp.fargateProfileName ?? "");
    sections.push(`\n### ${name}`);
    sections.push(`Role: ${sanitizeForOutput(fp.podExecutionRoleArn ?? "N/A")}`);
    for (const sel of (fp.selectors ?? [])) {
      const ns = sanitizeForOutput(sel.namespace ?? "*");
      const labels = Object.entries(sel.labels ?? {})
        .map(([k, v]) => `${sanitizeForOutput(k as string)}=${sanitizeForOutput(v as string)}`)
        .join(", ");
      sections.push(`  Namespace: ${ns}${labels ? ` | Labels: ${labels}` : ""}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, profiles.length, profiles.length, 0);

  const hints: string[] = [
    "Use tl_eks_cluster_status for full cluster overview",
    "Fargate profiles define which pods run on Fargate vs EC2 nodegroups",
    "Pods must match a selector (namespace + labels) to run on Fargate",
  ];

  return { content: trimmed, hints, pagination };
};
