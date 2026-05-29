import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SageMakerProvider } from "../../adapter/client.js";
import type { SagemakerFeatureStoreParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListFeatureGroupsCommand,
  DescribeFeatureGroupCommand,
} from "@aws-sdk/client-sagemaker";

export const sagemakerFeatureStoreHandler = async (
  params: SagemakerFeatureStoreParams,
  ctx: ToolContext<SageMakerProvider>,
): Promise<ToolResult> => {

  // Single feature group deep-dive
  if (params.feature_group_name) {
    const detail = await ctx.provider.sagemaker.send(
      new DescribeFeatureGroupCommand({ FeatureGroupName: params.feature_group_name }),
    );

    const sections: string[] = [];
    const safeName = sanitizeForOutput(detail.FeatureGroupName ?? params.feature_group_name);
    const status = sanitizeForOutput(detail.FeatureGroupStatus ?? "unknown");

    sections.push(`## Feature Group: ${safeName}`);
    sections.push(`Status: ${status}`);
    sections.push(`ARN: ${sanitizeForOutput(detail.FeatureGroupArn ?? "")}`);
    sections.push(`Created: ${sanitizeForOutput(detail.CreationTime?.toISOString() ?? "unknown")}`);
    sections.push(`Record ID Feature: ${sanitizeForOutput(detail.RecordIdentifierFeatureName ?? "")}`);
    sections.push(`Event Time Feature: ${sanitizeForOutput(detail.EventTimeFeatureName ?? "")}`);

    // Feature definitions
    const features = detail.FeatureDefinitions ?? [];
    sections.push("");
    sections.push(`## Feature Definitions (${features.length})`);
    for (const f of features.slice(0, 20)) {
      sections.push(`  ${sanitizeForOutput(f.FeatureName ?? "")}: ${sanitizeForOutput(f.FeatureType ?? "")}`);
    }
    if (features.length > 20) {
      sections.push(`  ... and ${features.length - 20} more`);
    }

    // Online store
    sections.push("");
    sections.push("## Online Store");
    if (detail.OnlineStoreConfig) {
      sections.push(`Enabled: true`);
      sections.push(`Security: ${detail.OnlineStoreConfig.SecurityConfig?.KmsKeyId ? "KMS encrypted" : "default encryption"}`);
    } else {
      sections.push("Enabled: false");
    }

    // Offline store
    sections.push("");
    sections.push("## Offline Store");
    if (detail.OfflineStoreConfig) {
      const s3Config = detail.OfflineStoreConfig.S3StorageConfig;
      sections.push(`Enabled: true`);
      if (s3Config?.S3Uri) sections.push(`S3 URI: ${sanitizeForOutput(s3Config.S3Uri)}`);
      sections.push(`Catalog: ${detail.OfflineStoreConfig.DataCatalogConfig ? "AWS Glue Data Catalog" : "none"}`);
      if (detail.OfflineStoreStatus) {
        sections.push(`Offline Store Status: ${sanitizeForOutput(detail.OfflineStoreStatus.Status ?? "")}`);
      }
    } else {
      sections.push("Enabled: false");
    }

    if (detail.FailureReason) {
      sections.push("");
      sections.push(`## Failure: ${sanitizeForOutput(detail.FailureReason)}`);
    }

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

    return {
      content: trimmed,
      hints: [
        "Use tl_sagemaker_training_jobs to see jobs consuming features from this group",
        "Use tl_sagemaker_endpoint_health to check endpoints using models trained on these features",
        ...(features.length > 50 ? ["Large feature group detected — consider feature selection for training efficiency"] : []),
      ],
      pagination,
    };
  }

  // List all feature groups
  const response = await ctx.provider.sagemaker.send(
    new ListFeatureGroupsCommand({
      MaxResults: params.limit ?? 20,
      SortBy: "CreationTime",
      SortOrder: "Descending",
    }),
  );

  const groups = response.FeatureGroupSummaries ?? [];

  if (groups.length === 0) {
    throw noDataError("feature groups", "this account/region");
  }

  // Status distribution
  const statusCounts: Record<string, number> = {};
  for (const g of groups) {
    const s = g.FeatureGroupStatus ?? "unknown";
    statusCounts[s] = (statusCounts[s] ?? 0) + 1;
  }

  // FeatureGroupSummary does not include store config — report only status
  const sections: string[] = [];
  sections.push(`## SageMaker Feature Groups (${groups.length})`);
  sections.push("");

  sections.push("Status Distribution:");
  for (const [s, count] of Object.entries(statusCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${s}: ${count}`);
  }
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = groups.slice(0, maxResults);

  const headers = ["Name", "Status", "Created"];
  const rows = shown.map((g) => ({
    Name: sanitizeForOutput(g.FeatureGroupName ?? ""),
    Status: sanitizeForOutput(g.FeatureGroupStatus ?? "unknown"),
    Created: sanitizeForOutput(g.CreationTime?.toISOString().slice(0, 10) ?? ""),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, groups.length, shown.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_sagemaker_feature_store with feature_group_name for deep inspection",
      "Use tl_sagemaker_training_jobs to see training jobs using these feature groups",
    ],
    pagination,
  };
};
