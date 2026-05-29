import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import type { EmrClusterHealthParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListClustersCommand,
  DescribeClusterCommand,
  type ClusterState,
  type ClusterSummary,
} from "@aws-sdk/client-emr";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const emrClusterHealthHandler = async (rawParams: EmrClusterHealthParams, ctx: ToolContext<AwsDataProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const clusterStates = (params.cluster_states ?? ["STARTING", "BOOTSTRAPPING", "RUNNING", "WAITING", "TERMINATING"]) as ClusterState[];

  // Paginate ListClusters with hard cap of 10 pages, supporting cursor continuation
  const allClusters: ClusterSummary[] = [];
  let listMarker: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  for (let page = 0; page < MAX_PAGES; page++) {
    const listResp = await ctx.provider.emr.send(
      new ListClustersCommand({ ClusterStates: clusterStates, Marker: listMarker }),
    );
    allClusters.push(...(listResp.Clusters ?? []));
    listMarker = listResp.Marker;
    if (!listMarker) break;
  }

  let clusters = allClusters;
  const truncatedByPageCap = !!listMarker;

  if (clusters.length === 0) {
    throw noDataError("EMR clusters", `states=${clusterStates.join(",")}`);
  }

  const maxItems = params.limit ?? 20;
  clusters = clusters.slice(0, maxItems);

  // Fetch details per cluster (best-effort, parallel)
  const detailPromises = clusters.map(c =>
    ctx.provider.emr.send(new DescribeClusterCommand({ ClusterId: c.Id! }))
      .then(r => r.Cluster ?? null)
      .catch(() => null),
  );
  const details = await Promise.all(detailPromises);

  // State distribution
  const stateCounts: Record<string, number> = {};
  for (const c of clusters) {
    const state = c.Status?.State ?? "UNKNOWN";
    stateCounts[state] = (stateCounts[state] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## EMR Clusters (${clusters.length})`);
  sections.push("");

  sections.push("State Distribution:");
  for (const [state, count] of Object.entries(stateCounts)) {
    sections.push(`  ${state}: ${count}`);
  }
  sections.push("");

  // Release label distribution
  const releaseCounts: Record<string, number> = {};
  for (const d of details) {
    if (!d) continue;
    const rel = d.ReleaseLabel ?? "unknown";
    releaseCounts[rel] = (releaseCounts[rel] ?? 0) + 1;
  }

  if (Object.keys(releaseCounts).length > 0) {
    sections.push("Release Label Distribution:");
    for (const [rel, count] of Object.entries(releaseCounts).sort((a, b) => b[1] - a[1])) {
      sections.push(`  ${rel}: ${count}`);
    }
    sections.push("");
  }

  const maxResults = getMaxResults("concise");
  const shown = clusters.slice(0, maxResults);

  const headers = ["ClusterId", "Name", "State", "Release", "NormalizedInstanceHours", "AutoTerminate", "UpSince"];
  const rows = shown.map((c, i) => {
    const detail = details[i];
    const normalizedHours = detail?.NormalizedInstanceHours ?? 0;
    const autoTerm = detail?.AutoTerminate ?? false;
    const createdAt = c.Status?.Timeline?.CreationDateTime;

    return {
      ClusterId: sanitizeForOutput(c.Id ?? ""),
      Name: sanitizeForOutput(c.Name ?? ""),
      State: sanitizeForOutput(c.Status?.State ?? "UNKNOWN"),
      Release: sanitizeForOutput(detail?.ReleaseLabel ?? "N/A"),
      NormalizedInstanceHours: String(normalizedHours),
      AutoTerminate: autoTerm ? "yes" : "no",
      UpSince: sanitizeForOutput(createdAt?.toISOString?.() ?? "N/A").slice(0, 16),
    };
  });

  sections.push(formatCSV(headers, rows));

  // Warnings
  const longRunning = details.filter(d => {
    if (!d) return false;
    return !d.AutoTerminate && (d.Status?.State === "WAITING" || d.Status?.State === "RUNNING");
  });
  if (longRunning.length > 0) {
    sections.push("");
    sections.push(`WARNING: ${longRunning.length} cluster(s) are RUNNING/WAITING without auto-terminate — potential cost leak`);
  }

  const unhealthy = clusters.filter(c => c.Status?.State === "TERMINATED_WITH_ERRORS");
  if (unhealthy.length > 0) {
    sections.push("");
    sections.push(`WARNING: ${unhealthy.length} cluster(s) terminated with errors`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, clusters.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_emr_step_failure_triage to investigate failed steps on a specific cluster",
    "Use tl_emr_instance_fleet_status to check instance fleet capacity",
    ...(longRunning.length > 0 ? ["Consider enabling auto-terminate or step-based clusters to control costs"] : []),
    ...(truncatedByPageCap ? [`Result truncated — ${allClusters.length} clusters processed. Pass cursor="${listMarker}" to continue from this point.`] : []),
  ];

  const finalPagination = truncatedByPageCap && listMarker
    ? { ...pagination, hasMore: true, nextCursor: listMarker }
    : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
