import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import type { EcsTaskDefinitionInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListTaskDefinitionsCommand,
  DescribeTaskDefinitionCommand,
} from "@aws-sdk/client-ecs";

export const ecsTaskDefinitionInventoryHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<AwsContainersProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as EcsTaskDefinitionInventoryParams;
  const limit = params.limit ?? 20;

  const listOpts: Record<string, unknown> = {
    maxResults: Math.min(limit, 100),
    sort: "DESC",
    status: "ACTIVE",
  };
  if (params.family) {
    listOpts["familyPrefix"] = params.family;
  }

  const listResp = await ctx.provider.ecs.send(new ListTaskDefinitionsCommand(listOpts as any));
  const tdArns = listResp.taskDefinitionArns ?? [];

  if (tdArns.length === 0) {
    throw noDataError("task definitions", params.family ? `family '${params.family}'` : "this account/region");
  }

  // Describe first N task definitions
  const maxResults = getMaxResults("concise");
  const toDescribe = tdArns.slice(0, maxResults);

  const descResults = await Promise.allSettled(
    toDescribe.map(arn => ctx.provider.ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: arn })))
  );

  const taskDefs = descResults
    .filter((r): r is PromiseFulfilledResult<any> => r.status === "fulfilled")
    .map(r => r.value.taskDefinition)
    .filter(Boolean);

  if (taskDefs.length === 0) {
    throw noDataError("task definitions", "this account/region");
  }

  const sections: string[] = [];
  sections.push(`## ECS Task Definitions (${tdArns.length} total, showing ${taskDefs.length})`);
  sections.push("");

  const headers = ["Family:Rev", "CPU", "Memory", "Network", "Compat", "Containers"];
  const rows = taskDefs.map((td: any) => ({
    "Family:Rev": sanitizeForOutput(`${td.family ?? ""}:${td.revision ?? 0}`),
    CPU: sanitizeForOutput(td.cpu ?? "shared"),
    Memory: sanitizeForOutput(td.memory ?? "shared"),
    Network: sanitizeForOutput(td.networkMode ?? "bridge"),
    Compat: (td.requiresCompatibilities ?? []).map((c: string) => sanitizeForOutput(c)).join("/") || "EC2",
    Containers: `${(td.containerDefinitions ?? []).length}`,
  }));

  sections.push(formatCSV(headers, rows));

  // Container details for each task definition
  sections.push("");
  sections.push("## Container Details");
  for (const td of taskDefs) {
    const family = sanitizeForOutput(`${td.family}:${td.revision}`);
    sections.push(`\n### ${family}`);
    for (const c of (td.containerDefinitions ?? [])) {
      const name = sanitizeForOutput(c.name ?? "");
      const image = sanitizeForOutput(c.image ?? "");
      const cpu = c.cpu ?? 0;
      const memLimit = c.memory ?? 0;
      const memRes = c.memoryReservation ?? 0;
      const essential = c.essential !== false;
      const ports = (c.portMappings ?? []).map((pm: any) => `${pm.containerPort ?? 0}/${pm.protocol ?? "tcp"}`).join(", ");
      sections.push(`  ${name}: ${image}`);
      sections.push(`    CPU: ${cpu} | Mem: ${memLimit}/${memRes}MB | Essential: ${essential}${ports ? ` | Ports: ${ports}` : ""}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, tdArns.length, taskDefs.length, 0);

  const hints: string[] = [
    "Use tl_container_security_scan to audit secrets and network modes in these definitions",
    "Use tl_ecs_service_health to see which services use these task definitions",
  ];

  return { content: trimmed, hints, pagination };
};
