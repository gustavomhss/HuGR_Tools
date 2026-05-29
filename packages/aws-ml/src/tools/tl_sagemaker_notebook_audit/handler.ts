import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SageMakerProvider } from "../../adapter/client.js";
import type { SagemakerNotebookAuditParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListNotebookInstancesCommand,
  type NotebookInstanceSortKey,
  type NotebookInstanceSortOrder,
  type NotebookInstanceStatus,
} from "@aws-sdk/client-sagemaker";

// NotebookInstanceSummary may include additional fields at runtime
// that the SDK type definition does not expose. We cast to access them.
interface NotebookSummaryExt {
  NotebookInstanceName?: string;
  NotebookInstanceStatus?: string;
  InstanceType?: string;
  CreationTime?: Date;
  NotebookInstanceArn?: string;
  AdditionalCodeRepositories?: string[];
  DefaultCodeRepository?: string;
  // These may or may not be present depending on SDK version
  [key: string]: unknown;
}

export const sagemakerNotebookAuditHandler = async (
  params: SagemakerNotebookAuditParams,
  ctx: ToolContext<SageMakerProvider>,
): Promise<ToolResult> => {

  const listParams: { StatusEquals?: NotebookInstanceStatus; MaxResults?: number; SortBy?: NotebookInstanceSortKey; SortOrder?: NotebookInstanceSortOrder } = {
    MaxResults: params.limit ?? 20,
    SortBy: "CreationTime" as NotebookInstanceSortKey,
    SortOrder: "Descending" as NotebookInstanceSortOrder,
  };
  if (params.status_filter) {
    listParams.StatusEquals = params.status_filter as NotebookInstanceStatus;
  }

  const response = await ctx.provider.sagemaker.send(new ListNotebookInstancesCommand(listParams));
  const notebooks = (response.NotebookInstances ?? []) as NotebookSummaryExt[];

  if (notebooks.length === 0) {
    throw noDataError("notebook instances", params.status_filter ? `status=${params.status_filter}` : "this account/region");
  }

  // Status distribution
  const statusCounts: Record<string, number> = {};
  const instanceTypeCounts: Record<string, number> = {};
  for (const nb of notebooks) {
    const s = nb.NotebookInstanceStatus ?? "unknown";
    statusCounts[s] = (statusCounts[s] ?? 0) + 1;
    const t = nb.InstanceType ?? "unknown";
    instanceTypeCounts[t] = (instanceTypeCounts[t] ?? 0) + 1;
  }

  // Security audit (DirectInternetAccess/RootAccess may be present at runtime)
  const securityIssues: string[] = [];
  const directInternetCount = notebooks.filter(nb => nb["DirectInternetAccess"] === "Enabled").length;
  const rootAccessCount = notebooks.filter(nb => nb["RootAccess"] === "Enabled").length;
  const runningCount = notebooks.filter(nb => nb.NotebookInstanceStatus === "InService").length;

  if (directInternetCount > 0) {
    securityIssues.push(`${directInternetCount} notebook(s) with DIRECT INTERNET ACCESS enabled`);
  }
  if (rootAccessCount > 0) {
    securityIssues.push(`${rootAccessCount} notebook(s) with ROOT ACCESS enabled`);
  }

  // Cost concerns
  const costIssues: string[] = [];
  const expensiveTypes = ["ml.p3", "ml.p4", "ml.g4", "ml.g5", "ml.p5"];
  const expensiveRunning = notebooks.filter(nb =>
    nb.NotebookInstanceStatus === "InService" &&
    expensiveTypes.some(t => (nb.InstanceType ?? "").startsWith(t)),
  );
  if (expensiveRunning.length > 0) {
    costIssues.push(`${expensiveRunning.length} GPU instance(s) currently running (cost risk)`);
  }

  const sections: string[] = [];
  sections.push(`## SageMaker Notebook Instances (${notebooks.length})`);
  sections.push("");

  sections.push("Status Distribution:");
  for (const [s, count] of Object.entries(statusCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${s}: ${count}`);
  }
  sections.push("");

  sections.push("Instance Type Distribution:");
  for (const [t, count] of Object.entries(instanceTypeCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${t}: ${count}`);
  }
  sections.push("");

  // Security assessment
  sections.push("## Security Audit");
  if (securityIssues.length === 0) {
    sections.push("No security issues detected.");
  } else {
    for (const issue of securityIssues) sections.push(`  WARNING: ${issue}`);
  }
  sections.push("");

  // Cost assessment
  sections.push("## Cost Assessment");
  sections.push(`Running Instances: ${runningCount}`);
  if (costIssues.length > 0) {
    for (const issue of costIssues) sections.push(`  WARNING: ${issue}`);
  }
  sections.push("");

  // Table
  const maxResults = getMaxResults("concise");
  const shown = notebooks.slice(0, maxResults);

  const headers = ["Name", "Status", "InstanceType", "Created"];
  const rows = shown.map((nb) => ({
    Name: sanitizeForOutput(nb.NotebookInstanceName ?? ""),
    Status: sanitizeForOutput(nb.NotebookInstanceStatus ?? "unknown"),
    InstanceType: sanitizeForOutput(nb.InstanceType ?? ""),
    Created: sanitizeForOutput(nb.CreationTime?.toISOString().slice(0, 10) ?? ""),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, notebooks.length, shown.length, 0);

  return {
    content: trimmed,
    hints: [
      ...(directInternetCount > 0 ? ["Disable direct internet access on notebooks for security compliance"] : []),
      ...(rootAccessCount > 0 ? ["Consider disabling root access on notebooks unless required"] : []),
      ...(expensiveRunning.length > 0 ? ["Stop unused GPU notebooks to reduce costs"] : []),
      "Use tl_sagemaker_training_jobs to check training jobs launched from notebooks",
    ],
    pagination,
  };
};
