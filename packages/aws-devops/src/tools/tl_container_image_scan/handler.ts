import type { ToolHandler } from "../../server.js";
import type { ContainerImageScanParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { DescribeImageScanFindingsCommand } from "@aws-sdk/client-ecr";

export const containerImageScanHandler: ToolHandler = async (rawParams, ctx) => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "repository_name");
  const params = rawParams as unknown as ContainerImageScanParams;

  const resp = await ctx.ecr.send(new DescribeImageScanFindingsCommand({
    repositoryName: params.repository_name,
    imageId: { imageTag: params.image_tag ?? "latest" },
  }));

  const findings = resp.imageScanFindings?.findings ?? [];
  const counts = resp.imageScanFindings?.findingSeverityCounts ?? {};

  const sections: string[] = [];
  sections.push(`## Container Image Scan: ${sanitizeForOutput(params.repository_name)}:${params.image_tag ?? "latest"}`);
  sections.push(`Severity Counts: ${Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(", ")}`);

  for (const f of findings.slice(0, 20)) {
    const name = sanitizeForOutput(f.name ?? "");
    const sev = sanitizeForOutput(f.severity ?? "");
    const desc = sanitizeForOutput(f.description ?? "").slice(0, 100);
    sections.push(`  ${sev}: ${name} — ${desc}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_ecr_lifecycle_audit for retention policy review"], pagination };
};
