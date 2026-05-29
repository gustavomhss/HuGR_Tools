import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import type { EcsClusterOverviewParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListClustersCommand,
  DescribeClustersCommand,
} from "@aws-sdk/client-ecs";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const ecsClusterOverviewHandler = async (
  rawParams: EcsClusterOverviewParams,
  ctx: ToolContext<AwsContainersProvider>,
): Promise<ToolResult> => {
  const params = rawParams;

  // Paginate ListClusters to collect all cluster ARNs
  const clusterArns: string[] = [];
  let nextToken: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await ctx.provider.ecs.send(new ListClustersCommand({ maxResults: 100, nextToken }));
    clusterArns.push(...(resp.clusterArns ?? []));
    nextToken = resp.nextToken;
    if (!nextToken) break;
  }
  if (nextToken) truncated = true;

  if (clusterArns.length === 0) {
    throw noDataError("ECS clusters", "this account/region");
  }

  const descResp = await ctx.provider.ecs.send(new DescribeClustersCommand({
    clusters: clusterArns,
    include: ["STATISTICS", "SETTINGS"],
  }));
  const clusters = descResp.clusters ?? [];

  if (clusters.length === 0) {
    throw noDataError("ECS clusters", "this account/region");
  }

  // Summary stats
  let totalServices = 0;
  let totalTasks = 0;
  let totalInstances = 0;
  const statusCounts: Record<string, number> = {};

  for (const c of clusters) {
    totalServices += c.activeServicesCount ?? 0;
    totalTasks += c.runningTasksCount ?? 0;
    totalInstances += c.registeredContainerInstancesCount ?? 0;
    const st = c.status ?? "UNKNOWN";
    statusCounts[st] = (statusCounts[st] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## ECS Clusters (${clusters.length})`);
  sections.push(`Total Services: ${totalServices} | Running Tasks: ${totalTasks} | Container Instances: ${totalInstances}`);
  sections.push("");

  // Status distribution
  sections.push("Status Distribution:");
  for (const [st, count] of Object.entries(statusCounts)) {
    sections.push(`  ${st}: ${count}`);
  }
  sections.push("");

  // Clusters table
  const maxResults = getMaxResults("concise");
  const shown = clusters.slice(0, maxResults);

  const headers = ["Name", "Status", "Services", "Tasks", "Instances", "CapacityProviders"];
  const rows = shown.map(c => ({
    Name: sanitizeForOutput(c.clusterName ?? ""),
    Status: sanitizeForOutput(c.status ?? ""),
    Services: `${c.activeServicesCount ?? 0}`,
    Tasks: `${c.runningTasksCount ?? 0}`,
    Instances: `${c.registeredContainerInstancesCount ?? 0}`,
    CapacityProviders: (c.capacityProviders ?? []).map(cp => sanitizeForOutput(cp)).join("; ") || "none",
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, clusters.length, shown.length, 0);

  const baseHints: string[] = [
    "Use tl_ecs_service_health for deep inspection of services in a cluster",
    "Use tl_ecs_capacity_audit to check container instance utilization",
    "Use tl_ecs_task_failure_triage to investigate failed tasks",
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${clusterArns.length} clusters processed. Pass cursor="${nextToken}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated ? { ...pagination, hasMore: true, nextCursor: nextToken } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
