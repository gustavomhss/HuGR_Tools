import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import type { EcsCapacityAuditParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListContainerInstancesCommand,
  DescribeContainerInstancesCommand,
  DescribeCapacityProvidersCommand,
  DescribeClustersCommand,
} from "@aws-sdk/client-ecs";

export const ecsCapacityAuditHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<AwsContainersProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "cluster");
  const params = rawParams as unknown as EcsCapacityAuditParams;
  const cluster = params.cluster;

  // Get cluster info + capacity providers in parallel
  const [clusterResp, instanceListResp] = await Promise.allSettled([
    ctx.provider.ecs.send(new DescribeClustersCommand({ clusters: [cluster], include: ["STATISTICS", "SETTINGS"] })),
    ctx.provider.ecs.send(new ListContainerInstancesCommand({ cluster, maxResults: 100 })),
  ]);

  if (clusterResp.status === "rejected") {
    throw clusterResp.reason as Error;
  }
  const clusterInfo = clusterResp.value.clusters?.[0];
  if (!clusterInfo || clusterInfo.status === "INACTIVE") {
    throw noDataError(cluster, "ECS clusters");
  }

  const sections: string[] = [];
  sections.push(`## ECS Capacity Audit — ${sanitizeForOutput(clusterInfo.clusterName ?? cluster)}`);
  sections.push("");

  // Capacity Providers
  const cpNames = clusterInfo.capacityProviders ?? [];
  if (cpNames.length > 0) {
    const cpResp = await ctx.provider.ecs.send(new DescribeCapacityProvidersCommand({
      capacityProviders: cpNames,
    }));
    const cps = cpResp.capacityProviders ?? [];

    sections.push("## Capacity Providers");
    for (const cp of cps) {
      const name = sanitizeForOutput(cp.name ?? "");
      const status = sanitizeForOutput(cp.status ?? "");
      const asg = cp.autoScalingGroupProvider;
      if (asg) {
        const managed = asg.managedScaling;
        sections.push(`  ${name} (${status}): ASG=${sanitizeForOutput(asg.autoScalingGroupArn ?? "")}`);
        if (managed) {
          sections.push(`    Managed Scaling: ${sanitizeForOutput(managed.status ?? "DISABLED")} | Target: ${managed.targetCapacity ?? "N/A"}% | Min: ${managed.minimumScalingStepSize ?? 0} | Max: ${managed.maximumScalingStepSize ?? 0}`);
        }
      } else {
        sections.push(`  ${name} (${status}): FARGATE`);
      }
    }
    sections.push("");
  }

  // Container Instances
  const instanceArns = instanceListResp.status === "fulfilled"
    ? (instanceListResp.value.containerInstanceArns ?? [])
    : [];

  if (instanceArns.length > 0) {
    const descResp = await ctx.provider.ecs.send(new DescribeContainerInstancesCommand({
      cluster,
      containerInstances: instanceArns,
    }));
    const instances = descResp.containerInstances ?? [];

    let totalCpuReg = 0, totalCpuRem = 0;
    let totalMemReg = 0, totalMemRem = 0;
    let disconnected = 0;

    sections.push(`## Container Instances (${instances.length})`);
    const headers = ["Instance", "EC2", "Status", "CPU Used%", "Mem Used%", "Tasks", "Agent"];
    const rows = instances.map(ci => {
      const cpuReg = ci.registeredResources?.find(r => r.name === "CPU")?.integerValue ?? 0;
      const cpuRem = ci.remainingResources?.find(r => r.name === "CPU")?.integerValue ?? 0;
      const memReg = ci.registeredResources?.find(r => r.name === "MEMORY")?.integerValue ?? 0;
      const memRem = ci.remainingResources?.find(r => r.name === "MEMORY")?.integerValue ?? 0;

      totalCpuReg += cpuReg;
      totalCpuRem += cpuRem;
      totalMemReg += memReg;
      totalMemRem += memRem;

      if (!ci.agentConnected) disconnected++;

      const cpuUsed = cpuReg > 0 ? Math.round(((cpuReg - cpuRem) / cpuReg) * 100) : 0;
      const memUsed = memReg > 0 ? Math.round(((memReg - memRem) / memReg) * 100) : 0;

      const instanceShort = (ci.containerInstanceArn ?? "").split("/").pop() ?? "";

      return {
        Instance: sanitizeForOutput(instanceShort).slice(0, 12),
        EC2: sanitizeForOutput(ci.ec2InstanceId ?? ""),
        Status: sanitizeForOutput(ci.status ?? ""),
        "CPU Used%": `${cpuUsed}%`,
        "Mem Used%": `${memUsed}%`,
        Tasks: `${ci.runningTasksCount ?? 0}`,
        Agent: ci.agentConnected ? "OK" : "DISCONNECTED",
      };
    });
    sections.push(formatCSV(headers, rows));

    // Aggregate utilization
    sections.push("");
    sections.push("## Aggregate Utilization");
    const aggCpuUsed = totalCpuReg > 0 ? Math.round(((totalCpuReg - totalCpuRem) / totalCpuReg) * 100) : 0;
    const aggMemUsed = totalMemReg > 0 ? Math.round(((totalMemReg - totalMemRem) / totalMemReg) * 100) : 0;
    sections.push(`CPU: ${aggCpuUsed}% (${totalCpuReg - totalCpuRem}/${totalCpuReg} units)`);
    sections.push(`Memory: ${aggMemUsed}% (${totalMemReg - totalMemRem}/${totalMemReg} MB)`);
    if (disconnected > 0) {
      sections.push(`WARNING: ${disconnected} agent(s) disconnected`);
    }
  } else {
    sections.push("## Container Instances");
    sections.push("No EC2 container instances (cluster may be Fargate-only)");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_ecs_service_health to see service-level task placement",
    "Use tl_container_cost_overview for cost analysis",
    ...(instanceArns.length === 0 ? ["This appears to be a Fargate-only cluster — no EC2 instances to audit"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
