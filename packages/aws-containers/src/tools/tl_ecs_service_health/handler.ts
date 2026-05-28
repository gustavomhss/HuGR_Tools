import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import type { EcsServiceHealthParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DescribeClustersCommand,
  ListServicesCommand,
  DescribeServicesCommand,
  ListTasksCommand,
  DescribeTasksCommand,
} from "@aws-sdk/client-ecs";

export const ecsServiceHealthHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<AwsContainersProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "cluster");
  const params = rawParams as unknown as EcsServiceHealthParams;
  const cluster = params.cluster;

  // Get cluster info
  const clusterResp = await ctx.provider.ecs.send(new DescribeClustersCommand({
    clusters: [cluster],
    include: ["STATISTICS"],
  }));
  const clusterInfo = clusterResp.clusters?.[0];
  if (!clusterInfo || clusterInfo.status === "INACTIVE") {
    throw noDataError(cluster, "ECS clusters");
  }

  // List services
  let serviceArns: string[];
  if (params.service) {
    serviceArns = [params.service];
  } else {
    const listResp = await ctx.provider.ecs.send(new ListServicesCommand({ cluster, maxResults: 50 }));
    serviceArns = listResp.serviceArns ?? [];
  }

  if (serviceArns.length === 0) {
    throw noDataError("services", `cluster '${cluster}'`);
  }

  // Describe services (batch max 10)
  const allServices = [];
  for (let i = 0; i < serviceArns.length; i += 10) {
    const batch = serviceArns.slice(i, i + 10);
    const descResp = await ctx.provider.ecs.send(new DescribeServicesCommand({ cluster, services: batch }));
    allServices.push(...(descResp.services ?? []));
  }

  if (allServices.length === 0) {
    throw noDataError("services", `cluster '${cluster}'`);
  }

  const sections: string[] = [];
  const safeName = sanitizeForOutput(clusterInfo.clusterName ?? cluster);
  sections.push(`## ECS Cluster: ${safeName}`);
  sections.push(`Running Tasks: ${clusterInfo.runningTasksCount ?? 0} | Pending: ${clusterInfo.pendingTasksCount ?? 0}`);
  sections.push("");

  // Services table
  sections.push(`## Services (${allServices.length})`);
  const headers = ["Name", "Status", "Desired", "Running", "Pending", "LaunchType", "TaskDef"];
  const rows = allServices.map(s => {
    const tdParts = (s.taskDefinition ?? "").split("/");
    const tdShort = tdParts[tdParts.length - 1] ?? "";
    return {
      Name: sanitizeForOutput(s.serviceName ?? ""),
      Status: sanitizeForOutput(s.status ?? ""),
      Desired: `${s.desiredCount ?? 0}`,
      Running: `${s.runningCount ?? 0}`,
      Pending: `${s.pendingCount ?? 0}`,
      LaunchType: sanitizeForOutput(s.launchType ?? s.capacityProviderStrategy?.[0]?.capacityProvider ?? "unknown"),
      TaskDef: sanitizeForOutput(tdShort),
    };
  });
  sections.push(formatCSV(headers, rows));

  // Events (most recent per service)
  const unhealthy = allServices.filter(s => (s.runningCount ?? 0) < (s.desiredCount ?? 0));
  if (unhealthy.length > 0) {
    sections.push("");
    sections.push("## Health Warnings");
    for (const s of unhealthy) {
      const name = sanitizeForOutput(s.serviceName ?? "");
      sections.push(`  ${name}: ${s.runningCount}/${s.desiredCount} running (${(s.desiredCount ?? 0) - (s.runningCount ?? 0)} missing)`);
      // Show last 3 events
      const events = (s.events ?? []).slice(0, 3);
      for (const e of events) {
        const msg = sanitizeForOutput(e.message ?? "");
        sections.push(`    - ${msg}`);
      }
    }
  }

  // Deployments
  const deploying = allServices.filter(s =>
    (s.deployments ?? []).length > 1
  );
  if (deploying.length > 0) {
    sections.push("");
    sections.push("## Active Deployments");
    for (const s of deploying) {
      const name = sanitizeForOutput(s.serviceName ?? "");
      for (const d of (s.deployments ?? [])) {
        const status = sanitizeForOutput(d.status ?? "");
        sections.push(`  ${name}: ${status} — ${d.runningCount}/${d.desiredCount} (${sanitizeForOutput(d.rolloutState ?? "")})`);
      }
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, allServices.length, allServices.length, 0);

  const hints: string[] = [
    "Use tl_ecs_task_failure_triage to investigate failing tasks in this cluster",
    "Use tl_ecs_capacity_audit to check container instance utilization",
    ...(unhealthy.length > 0 ? ["WARNING: Some services are below desired count — check task failures"] : []),
    ...(deploying.length > 0 ? ["Active deployment in progress — monitor rollout state"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
