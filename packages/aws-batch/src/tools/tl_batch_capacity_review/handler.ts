import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { BatchProvider } from "../../adapter/client.js";
import type { BatchCapacityReviewParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeComputeEnvironmentsCommand, DescribeJobQueuesCommand } from "@aws-sdk/client-batch";
import type { CapacityFinding } from "./types.js";

export const batchCapacityReviewHandler = async (
  _rawParams: BatchCapacityReviewParams,
  ctx: ToolContext<BatchProvider>,
): Promise<ToolResult> => {
  const [rEnvs, rQueues] = await Promise.allSettled([
    ctx.provider.batch.send(new DescribeComputeEnvironmentsCommand({})),
    ctx.provider.batch.send(new DescribeJobQueuesCommand({})),
  ]);

  if (rEnvs.status === "rejected") throw rEnvs.reason;

  const envs = rEnvs.value.computeEnvironments ?? [];
  if (envs.length === 0) {
    throw noDataError("Batch resources", "this account/region");
  }

  const queues = rQueues.status === "fulfilled" ? (rQueues.value.jobQueues ?? []) : [];

  const findings: CapacityFinding[] = [];
  let totalMaxVcpus = 0;
  let totalDesiredVcpus = 0;
  let invalidEnvs = 0;
  let disabledQueues = 0;

  for (const env of envs) {
    const name = env.computeEnvironmentName ?? "";
    const maxVcpus = env.computeResources?.maxvCpus ?? 0;
    const desiredVcpus = env.computeResources?.desiredvCpus ?? 0;
    totalMaxVcpus += maxVcpus;
    totalDesiredVcpus += desiredVcpus;

    if (env.status === "INVALID") {
      invalidEnvs++;
      findings.push({ severity: "CRITICAL", resource: name, finding: "Compute environment is INVALID" });
    }

    const utilPct = maxVcpus > 0 ? (desiredVcpus / maxVcpus) * 100 : 0;
    if (utilPct > 90) {
      findings.push({ severity: "HIGH", resource: name, finding: `vCPU utilization at ${utilPct.toFixed(0)}% — approaching max capacity` });
    }
  }

  for (const q of queues) {
    if (q.state === "DISABLED") {
      disabledQueues++;
    }
    if (q.status === "INVALID") {
      findings.push({ severity: "CRITICAL", resource: q.jobQueueName ?? "", finding: "Job queue is INVALID" });
    }
  }

  const sections: string[] = [];
  sections.push("## Batch Capacity Review");
  sections.push(`Compute Environments: ${envs.length} | Job Queues: ${queues.length}`);
  sections.push(`Total Max vCPUs: ${totalMaxVcpus} | Currently Desired: ${totalDesiredVcpus}`);
  const overallUtil = totalMaxVcpus > 0 ? ((totalDesiredVcpus / totalMaxVcpus) * 100).toFixed(1) : "0";
  sections.push(`Overall Utilization: ${overallUtil}%`);
  sections.push(`Invalid Environments: ${invalidEnvs} | Disabled Queues: ${disabledQueues}`);
  sections.push("");

  // Per-environment breakdown
  sections.push("### Compute Environment Capacity");
  for (const env of envs) {
    const name = sanitizeForOutput(env.computeEnvironmentName ?? "");
    const min = env.computeResources?.minvCpus ?? 0;
    const max = env.computeResources?.maxvCpus ?? 0;
    const desired = env.computeResources?.desiredvCpus ?? 0;
    const util = max > 0 ? ((desired / max) * 100).toFixed(0) : "0";
    sections.push(`  ${name}: ${desired}/${max} vCPUs (${util}%) min=${min}`);
  }
  sections.push("");

  if (findings.length > 0) {
    sections.push(`## Findings (${findings.length})`);
    for (const f of findings) {
      sections.push(`  [${f.severity}] ${sanitizeForOutput(f.resource)}: ${f.finding}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, envs.length, envs.length, 0);

  const hints: string[] = [
    "Use tl_compute_environment_status for detailed per-environment view",
    "Use tl_job_queue_health to check queue health and scheduling",
    "Use tl_failed_job_triage if jobs are failing due to capacity issues",
    ...(invalidEnvs > 0 ? [`CRITICAL: ${invalidEnvs} compute environment(s) in INVALID state`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
