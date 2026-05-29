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

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const ecsTaskDefinitionInventoryHandler = async (
  rawParams: EcsTaskDefinitionInventoryParams,
  ctx: ToolContext<AwsContainersProvider>,
): Promise<ToolResult> => {
  const params = rawParams;

  // Paginate ListTaskDefinitions
  const tdArns: string[] = [];
  let nextToken: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const listOpts: Record<string, unknown> = {
      maxResults: 100,
      nextToken,
      sort: "DESC",
      status: "ACTIVE",
    };
    if (params.family) {
      listOpts["familyPrefix"] = params.family;
    }
    const listResp = await ctx.provider.ecs.send(new ListTaskDefinitionsCommand(listOpts as any));
    tdArns.push(...(listResp.taskDefinitionArns ?? []));
    nextToken = listResp.nextToken;
    if (!nextToken) break;
  }
  if (nextToken) truncated = true;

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

  const baseHints: string[] = [
    "Use tl_container_security_scan to audit secrets and network modes in these definitions",
    "Use tl_ecs_service_health to see which services use these task definitions",
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${tdArns.length} task definitions processed. Pass cursor="${nextToken}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated ? { ...pagination, hasMore: true, nextCursor: nextToken } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
