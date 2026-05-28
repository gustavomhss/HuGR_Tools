import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import type { EcsTaskFailureTriageParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListTasksCommand,
  DescribeTasksCommand,
} from "@aws-sdk/client-ecs";

export const ecsTaskFailureTriageHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<AwsContainersProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "cluster");
  const params = rawParams as unknown as EcsTaskFailureTriageParams;
  const cluster = params.cluster;
  const limit = params.limit ?? 20;

  // List stopped tasks
  const listOpts: Record<string, unknown> = {
    cluster,
    desiredStatus: "STOPPED",
    maxResults: Math.min(limit, 100),
  };
  if (params.service) {
    listOpts["serviceName"] = params.service;
  }

  const listResp = await ctx.provider.ecs.send(new ListTasksCommand(listOpts as any));
  const taskArns = listResp.taskArns ?? [];

  if (taskArns.length === 0) {
    throw noDataError("stopped tasks", `cluster '${cluster}'${params.service ? ` service '${params.service}'` : ""}`);
  }

  // Describe tasks (batch max 100)
  const descResp = await ctx.provider.ecs.send(new DescribeTasksCommand({
    cluster,
    tasks: taskArns.slice(0, 100),
  }));
  const tasks = descResp.tasks ?? [];

  if (tasks.length === 0) {
    throw noDataError("stopped tasks", `cluster '${cluster}'`);
  }

  // Analyze failure patterns
  const reasonCounts: Record<string, number> = {};
  const stopCodeCounts: Record<string, number> = {};

  const sections: string[] = [];
  sections.push(`## ECS Task Failure Triage — ${sanitizeForOutput(cluster)}`);
  sections.push(`Stopped tasks found: ${tasks.length}`);
  sections.push("");

  // Per-task details
  sections.push("## Failed Tasks");
  for (const task of tasks) {
    const taskId = (task.taskArn ?? "").split("/").pop() ?? "";
    const tdShort = (task.taskDefinitionArn ?? "").split("/").pop() ?? "";
    const reason = task.stoppedReason ?? "unknown";
    const stopCode = task.stopCode ?? "unknown";
    const stoppedAt = task.stoppedAt ? task.stoppedAt.toISOString() : "unknown";

    reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1;
    stopCodeCounts[stopCode] = (stopCodeCounts[stopCode] ?? 0) + 1;

    const exitCodes: string[] = [];
    for (const container of (task.containers ?? [])) {
      const cName = container.name ?? "unknown";
      const exitCode = container.exitCode;
      const cReason = container.reason ?? "";
      if (exitCode !== undefined && exitCode !== 0) {
        exitCodes.push(`${cName}:exit=${exitCode}${cReason ? ` (${sanitizeForOutput(cReason)})` : ""}`);
      }
    }

    sections.push(`  Task ${sanitizeForOutput(taskId)} [${sanitizeForOutput(tdShort)}]`);
    sections.push(`    Reason: ${sanitizeForOutput(reason)}`);
    sections.push(`    StopCode: ${sanitizeForOutput(stopCode)} | Stopped: ${sanitizeForOutput(stoppedAt)}`);
    if (exitCodes.length > 0) {
      sections.push(`    Containers: ${exitCodes.join(", ")}`);
    }
    sections.push("");
  }

  // Pattern summary
  sections.push("## Failure Patterns");
  sections.push("Stop Reasons:");
  for (const [reason, count] of Object.entries(reasonCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${sanitizeForOutput(reason)}: ${count}`);
  }
  sections.push("");
  sections.push("Stop Codes:");
  for (const [code, count] of Object.entries(stopCodeCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${sanitizeForOutput(code)}: ${count}`);
  }

  // Hints based on patterns
  const hasOOM = Object.keys(reasonCounts).some(r => r.toLowerCase().includes("outofmemory") || r.toLowerCase().includes("oom"));
  const hasEssential = Object.keys(reasonCounts).some(r => r.includes("Essential container"));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, tasks.length, tasks.length, 0);

  const hints: string[] = [
    "Use tl_ecs_service_health to check if the service has recovered",
    "Use tl_ecs_task_definition_inventory to inspect the task definition",
    "Check CloudWatch Logs for container stdout/stderr (log group typically /ecs/<task-def-family>)",
    ...(hasOOM ? ["OOM detected: increase task memory in the task definition"] : []),
    ...(hasEssential ? ["Essential container exited: check application logs for root cause"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
