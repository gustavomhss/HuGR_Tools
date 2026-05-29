import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { ImageCatalogParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeImagesCommand } from "@aws-sdk/client-ec2";

export const imageCatalogHandler = async (
  rawParams: ImageCatalogParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const response = await ctx.provider.ec2.send(new DescribeImagesCommand({
    ImageIds: params.image_ids,
    Owners: [params.owner ?? "self"],
  }));

  const images = response.Images ?? [];
  if (images.length === 0) {
    throw noDataError("AMIs", `owner=${params.owner ?? "self"}`);
  }

  let publicCount = 0;
  const archCounts: Record<string, number> = {};
  for (const img of images) {
    if (img.Public) publicCount++;
    const arch = img.Architecture ?? "unknown";
    archCounts[arch] = (archCounts[arch] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## AMI Catalog (${images.length})`);
  sections.push(`Public: ${publicCount} | Private: ${images.length - publicCount}`);
  sections.push("");

  sections.push("Architecture Distribution:");
  for (const [arch, count] of Object.entries(archCounts)) {
    sections.push(`  ${arch}: ${count}`);
  }
  sections.push("");

  const maxResults = getMaxResults("concise");
  const sorted = [...images].sort((a, b) => {
    const aDate = a.CreationDate ?? "";
    const bDate = b.CreationDate ?? "";
    return bDate.localeCompare(aDate);
  });
  const shown = sorted.slice(0, maxResults);

  const headers = ["AMI_ID", "Name", "State", "Arch", "Public", "Created", "Platform"];
  const rows = shown.map(img => ({
    AMI_ID: sanitizeForOutput(img.ImageId ?? ""),
    Name: sanitizeForOutput((img.Name ?? "").slice(0, 40)),
    State: sanitizeForOutput(img.State ?? ""),
    Arch: sanitizeForOutput(img.Architecture ?? ""),
    Public: img.Public ? "yes" : "no",
    Created: sanitizeForOutput((img.CreationDate ?? "").slice(0, 10)),
    Platform: sanitizeForOutput(img.PlatformDetails ?? ""),
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, images.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_instance_inventory to see which instances use these AMIs",
    ...(publicCount > 0 ? [`WARNING: ${publicCount} AMI(s) are publicly shared`] : []),
  ];

  return { content: trimmed, hints };
};
