import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SageMakerProvider } from "../../adapter/client.js";
import type { SagemakerEndpointHealthParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListEndpointsCommand,
  DescribeEndpointCommand,
  type EndpointStatus,
} from "@aws-sdk/client-sagemaker";

export const sagemakerEndpointHealthHandler = async (
  params: SagemakerEndpointHealthParams,
  ctx: ToolContext<SageMakerProvider>,
): Promise<ToolResult> => {

  // Single endpoint deep-dive
  if (params.endpoint_name) {
    const detail = await ctx.provider.sagemaker.send(
      new DescribeEndpointCommand({ EndpointName: params.endpoint_name }),
    );

    const sections: string[] = [];
    const safeName = sanitizeForOutput(detail.EndpointName ?? params.endpoint_name);
    const status = sanitizeForOutput(detail.EndpointStatus ?? "unknown");

    sections.push(`## Endpoint: ${safeName}`);
    sections.push(`Status: ${status}`);
    sections.push(`ARN: ${sanitizeForOutput(detail.EndpointArn ?? "")}`);
    sections.push(`Created: ${sanitizeForOutput(detail.CreationTime?.toISOString() ?? "unknown")}`);
    sections.push(`Last Modified: ${sanitizeForOutput(detail.LastModifiedTime?.toISOString() ?? "unknown")}`);

    if (detail.FailureReason) {
      sections.push(`Failure Reason: ${sanitizeForOutput(detail.FailureReason)}`);
    }

    // Production variants
    const variants = detail.ProductionVariants ?? [];
    if (variants.length > 0) {
      sections.push("");
      sections.push("## Production Variants");
      for (const v of variants) {
        const vName = sanitizeForOutput(v.VariantName ?? "");
        const vStatus = sanitizeForOutput(v.CurrentInstanceCount?.toString() ?? "0");
        sections.push(`  ${vName}: ${vStatus}/${v.DesiredInstanceCount ?? 0} instances, weight=${v.CurrentWeight ?? 0}`);
      }
    }

    // Pending deployment
    if (detail.PendingDeploymentSummary) {
      sections.push("");
      sections.push("## Pending Deployment");
      const pending = detail.PendingDeploymentSummary;
      const pendingVariants = pending.ProductionVariants ?? [];
      for (const pv of pendingVariants) {
        sections.push(`  ${sanitizeForOutput(pv.VariantName ?? "")}: ${pv.DesiredInstanceCount ?? 0} instances (${sanitizeForOutput(pv.InstanceType ?? "")})`);
      }
    }

    // Health assessment
    sections.push("");
    sections.push("## Health Assessment");
    const issues: string[] = [];
    if (status === "Failed") issues.push("Endpoint is in FAILED state");
    if (status === "Deleting") issues.push("Endpoint is being deleted");
    for (const v of variants) {
      if ((v.CurrentInstanceCount ?? 0) < (v.DesiredInstanceCount ?? 0)) {
        issues.push(`Variant ${sanitizeForOutput(v.VariantName ?? "")} has fewer instances than desired (${v.CurrentInstanceCount}/${v.DesiredInstanceCount})`);
      }
    }

    if (issues.length === 0) {
      sections.push("Health: HEALTHY");
    } else {
      sections.push("Health: UNHEALTHY");
      for (const i of issues) sections.push(`  - ${i}`);
    }

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

    return {
      content: trimmed,
      hints: [
        "Use tl_sagemaker_model_inventory to inspect the model backing this endpoint",
        "Use tl_sagemaker_training_jobs to check the training job that produced this model",
      ],
      pagination,
    };
  }

  // List all endpoints
  const listParams: { StatusEquals?: EndpointStatus; MaxResults?: number } = { MaxResults: 100 };
  if (params.status_filter) {
    listParams.StatusEquals = params.status_filter as EndpointStatus;
  }

  const response = await ctx.provider.sagemaker.send(new ListEndpointsCommand(listParams));
  const endpoints = response.Endpoints ?? [];

  if (endpoints.length === 0) {
    throw noDataError("endpoints", params.status_filter ? `status=${params.status_filter}` : "this account/region");
  }

  // Status distribution
  const statusCounts: Record<string, number> = {};
  for (const ep of endpoints) {
    const s = ep.EndpointStatus ?? "unknown";
    statusCounts[s] = (statusCounts[s] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## SageMaker Endpoints (${endpoints.length})`);
  sections.push("");

  sections.push("Status Distribution:");
  for (const [s, count] of Object.entries(statusCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${s}: ${count}`);
  }
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = endpoints.slice(0, maxResults);

  const headers = ["Name", "Status", "Created", "LastModified"];
  const rows = shown.map((ep) => ({
    Name: sanitizeForOutput(ep.EndpointName ?? ""),
    Status: sanitizeForOutput(ep.EndpointStatus ?? "unknown"),
    Created: sanitizeForOutput(ep.CreationTime?.toISOString().slice(0, 10) ?? ""),
    LastModified: sanitizeForOutput(ep.LastModifiedTime?.toISOString().slice(0, 10) ?? ""),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, endpoints.length, shown.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_sagemaker_endpoint_health with endpoint_name for deep inspection",
      "Use tl_sagemaker_model_inventory to see which models are deployed",
    ],
    pagination,
  };
};
