import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { LayerDependencyAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListLayersCommand,
  ListLayerVersionsCommand,
} from "@aws-sdk/client-lambda";

export const layerDependencyAuditHandler = async (
  rawParams: LayerDependencyAuditParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LayerDependencyAuditParams;
  const maxItems = params.limit ?? 50;

  const cmdInput: Record<string, unknown> = { MaxItems: maxItems };
  if (params.compatible_runtime) cmdInput.CompatibleRuntime = params.compatible_runtime;
  if (params.compatible_architecture) cmdInput.CompatibleArchitecture = params.compatible_architecture;

  const response = await ctx.provider.lambda.send(new ListLayersCommand(cmdInput));
  const layers = response.Layers ?? [];

  if (layers.length === 0) {
    throw noDataError("layers", "this account/region");
  }

  // Get version details for each layer (up to first 10)
  const layersToDetail = layers.slice(0, 10);
  const versionResults = await Promise.allSettled(
    layersToDetail.map(l =>
      ctx.provider.lambda.send(new ListLayerVersionsCommand({
        LayerName: l.LayerName!,
        MaxItems: 5,
      })),
    ),
  );

  const sections: string[] = [];
  sections.push(`## Layers (${layers.length})`);
  sections.push("");

  const headers = ["Name", "LatestVer", "Runtimes", "Archs", "Description"];
  const rows = layers.map(l => {
    const latest = l.LatestMatchingVersion;
    return {
      Name: sanitizeForOutput(l.LayerName ?? ""),
      LatestVer: String(latest?.Version ?? 0),
      Runtimes: (latest?.CompatibleRuntimes ?? []).join("; "),
      Archs: (latest?.CompatibleArchitectures ?? []).join("; "),
      Description: sanitizeForOutput(latest?.Description ?? "").slice(0, 60),
    };
  });

  sections.push(formatCSV(headers, rows));

  // Version details
  sections.push("");
  sections.push("## Version Details");
  for (let i = 0; i < layersToDetail.length; i++) {
    const layer = layersToDetail[i]!;
    const vr = versionResults[i];
    if (vr?.status === "fulfilled") {
      const versions = vr.value.LayerVersions ?? [];
      if (versions.length > 0) {
        sections.push(`\n### ${sanitizeForOutput(layer.LayerName ?? "")}`);
        for (const v of versions) {
          sections.push(`  v${v.Version}: ${sanitizeForOutput(v.Description ?? "no desc")} (${sanitizeForOutput(v.CreatedDate ?? "")})`);
        }
      }
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, layers.length, rows.length, 0);

  const hints: string[] = [
    "Layers with '*' in their policy grant public access",
    "Use tl_layer_version_inventory for detailed version history of a specific layer",
    "Layer versions are immutable — publish a new version to update content",
  ];

  return { content: trimmed, hints, pagination };
};
