import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListDetectorsCommand, GetDetectorCommand } from "@aws-sdk/client-guardduty";

export const guarddutyDetectorStatusHandler = async (_rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const listResp = await ctx.provider.guardduty.send(new ListDetectorsCommand({ MaxResults: 10 }));
  const detectorIds = listResp.DetectorIds ?? [];
  if (detectorIds.length === 0) throw noDataError("detectors", "GuardDuty");

  const details = await Promise.allSettled(detectorIds.map(id => ctx.provider.guardduty.send(new GetDetectorCommand({ DetectorId: id }))));
  const sections: string[] = [];
  sections.push(`## GuardDuty Detectors (${detectorIds.length})`);

  for (let i = 0; i < detectorIds.length; i++) {
    const d = details[i];
    const id = detectorIds[i]!;
    if (d?.status === "fulfilled") {
      const det = d.value;
      sections.push("");
      sections.push(`### Detector: ${sanitizeForOutput(id)}`);
      sections.push(`Status: ${sanitizeForOutput(det.Status ?? "unknown")} | Publishing: ${sanitizeForOutput(det.FindingPublishingFrequency ?? "")}`);
      sections.push(`Created: ${sanitizeForOutput(det.CreatedAt ?? "")}`);
      const features = det.Features ?? [];
      if (features.length > 0) {
        sections.push("Features:");
        for (const f of features) sections.push(`  ${sanitizeForOutput(f.Name ?? "")}: ${sanitizeForOutput(f.Status ?? "")}`);
      }
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_guardduty_finding_details for threat findings", "Use tl_threat_detection_dashboard for unified threat view"], pagination };
};
