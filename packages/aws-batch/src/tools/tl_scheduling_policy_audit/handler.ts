import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { BatchProvider } from "../../adapter/client.js";
import type { SchedulingPolicyAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeSchedulingPoliciesCommand, ListSchedulingPoliciesCommand } from "@aws-sdk/client-batch";

export const schedulingPolicyAuditHandler = async (
  params: SchedulingPolicyAuditParams,
  ctx: ToolContext<BatchProvider>,
): Promise<ToolResult> => {
  let arns = params.arns;
  if (!arns || arns.length === 0) {
    const listResponse = await ctx.provider.batch.send(new ListSchedulingPoliciesCommand({}));
    arns = (listResponse.schedulingPolicies ?? []).map(p => p.arn!).filter(Boolean);
  }

  if (arns.length === 0) {
    throw noDataError("scheduling policies", "this account/region");
  }

  const response = await ctx.provider.batch.send(new DescribeSchedulingPoliciesCommand({
    arns,
  }));

  const policies = response.schedulingPolicies ?? [];
  if (policies.length === 0) {
    throw noDataError("scheduling policies", "the specified ARNs");
  }

  const sections: string[] = [];
  sections.push(`## Batch Scheduling Policies (${policies.length})`);
  sections.push("");

  const headers = ["Name", "ARN", "FairSharePolicy", "ShareDecaySeconds", "ComputeReservation", "Shares"];
  const rows = policies.map(p => {
    const fsp = p.fairsharePolicy;
    return {
      Name: sanitizeForOutput(p.name ?? ""),
      ARN: sanitizeForOutput((p.arn ?? "").slice(-60)),
      FairSharePolicy: fsp ? "yes" : "no",
      ShareDecaySeconds: `${fsp?.shareDecaySeconds ?? "-"}`,
      ComputeReservation: `${fsp?.computeReservation ?? "-"}%`,
      Shares: `${fsp?.shareDistribution?.length ?? 0}`,
    };
  });
  sections.push(formatCSV(headers, rows));

  // Show share distributions
  for (const p of policies) {
    const shares = p.fairsharePolicy?.shareDistribution;
    if (shares && shares.length > 0) {
      sections.push("");
      sections.push(`### ${sanitizeForOutput(p.name ?? "")} — Share Distribution`);
      for (const s of shares) {
        sections.push(`  ${sanitizeForOutput(s.shareIdentifier ?? "")}: weight=${s.weightFactor ?? 0}`);
      }
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, policies.length, policies.length, 0);

  const hints: string[] = [
    "Use tl_job_queue_health to see which queues reference these scheduling policies",
    "Fair share scheduling ensures equitable resource distribution across share identifiers",
    "Compute reservation reserves a percentage of compute for high-priority shares",
  ];

  return { content: trimmed, hints, pagination };
};
