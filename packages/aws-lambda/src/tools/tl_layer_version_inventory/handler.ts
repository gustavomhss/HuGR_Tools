import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { LayerVersionInventoryParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListLayerVersionsCommand,
  GetLayerVersionCommand,
  type Runtime,
} from "@aws-sdk/client-lambda";

export const layerVersionInventoryHandler = async (
  rawParams: LayerVersionInventoryParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "layer_name");
  const params = rawParams as unknown as LayerVersionInventoryParams;

  const response = await ctx.provider.lambda.send(new ListLayerVersionsCommand({
    LayerName: params.layer_name,
    MaxItems: params.limit ?? 20,
    CompatibleRuntime: params.compatible_runtime as Runtime | undefined,
  }));
  const versions = response.LayerVersions ?? [];

  if (versions.length === 0) {
    throw noDataError(params.layer_name, "Lambda layers");
  }

  // Get details for latest version
  const latest = versions[0]!;
  let latestDetail = null;
  try {
    latestDetail = await ctx.provider.lambda.send(new GetLayerVersionCommand({
      LayerName: params.layer_name,
      VersionNumber: latest.Version!,
    }));
  } catch {
    // Non-critical, continue without detail
  }

  const sections: string[] = [];
  sections.push(`## Layer: ${sanitizeForOutput(params.layer_name)}`);
  if (latestDetail) {
    sections.push(`ARN: ${sanitizeForOutput(latestDetail.LayerArn ?? "")}`);
    if (latestDetail.LicenseInfo) sections.push(`License: ${sanitizeForOutput(latestDetail.LicenseInfo)}`);
  }
  sections.push(`Versions: ${versions.length}`);
  sections.push("");

  const headers = ["Version", "Description", "Runtimes", "Architectures", "Created"];
  const rows = versions.map(v => ({
    Version: `v${v.Version ?? 0}`,
    Description: sanitizeForOutput(v.Description ?? "").slice(0, 50),
    Runtimes: (v.CompatibleRuntimes ?? []).join("; "),
    Architectures: (v.CompatibleArchitectures ?? []).join("; "),
    Created: sanitizeForOutput(v.CreatedDate ?? "").slice(0, 10),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, versions.length, rows.length, 0);

  const hints: string[] = [
    "Layer versions are immutable — publish a new version to update content",
    "Use tl_layer_dependency_audit for a cross-layer audit with sharing policies",
    ...(latest.CompatibleRuntimes?.length === 0 ? ["Latest version has no compatible runtimes specified — may not work with newer runtimes"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
