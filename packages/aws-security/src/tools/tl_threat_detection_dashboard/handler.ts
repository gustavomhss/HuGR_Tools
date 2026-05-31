import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListDetectorsCommand } from "@aws-sdk/client-guardduty";
import { GetEnabledStandardsCommand } from "@aws-sdk/client-securityhub";
import { ListCoverageCommand } from "@aws-sdk/client-inspector2";

export const threatDetectionDashboardHandler = async (_rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const [rGd, rSh, rInsp] = await Promise.allSettled([
    ctx.provider.guardduty.send(new ListDetectorsCommand({ MaxResults: 1 })),
    ctx.provider.securityhub.send(new GetEnabledStandardsCommand({ MaxResults: 1 })),
    ctx.provider.inspector.send(new ListCoverageCommand({ maxResults: 1 })),
  ]);

  const sections: string[] = [];
  sections.push("## Threat Detection Dashboard");
  sections.push("");

  // GuardDuty
  const gdActive = rGd.status === "fulfilled" && (rGd.value.DetectorIds ?? []).length > 0;
  sections.push(`### GuardDuty: ${gdActive ? "ACTIVE" : "INACTIVE"}`);
  if (gdActive) sections.push(`  Detectors: ${(rGd.status === "fulfilled" ? rGd.value.DetectorIds ?? [] : []).length}`);

  // Security Hub
  const shActive = rSh.status === "fulfilled" && (rSh.value.StandardsSubscriptions ?? []).length > 0;
  sections.push(`### Security Hub: ${shActive ? "ACTIVE" : "INACTIVE"}`);
  if (shActive) sections.push(`  Standards: ${(rSh.status === "fulfilled" ? rSh.value.StandardsSubscriptions ?? [] : []).length}`);

  // Inspector
  const inspActive = rInsp.status === "fulfilled" && (rInsp.value.coveredResources ?? []).length > 0;
  sections.push(`### Inspector: ${inspActive ? "ACTIVE" : "INACTIVE"}`);

  sections.push("");
  sections.push("## Overall Status");
  const activeCount = [gdActive, shActive, inspActive].filter(Boolean).length;
  if (activeCount === 3) sections.push("All threat detection services are ACTIVE.");
  else if (activeCount === 0) sections.push("CRITICAL: No threat detection services are active!");
  else sections.push(`WARNING: Only ${activeCount}/3 threat detection services are active.`);

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return {
    content: trimmed,
    hints: [
      "Use tl_guardduty_detector_status for GuardDuty details",
      "Use tl_securityhub_standards_compliance for Security Hub details",
      "Use tl_inspector_coverage_report for Inspector details",
    ],
    pagination,
  };
};
