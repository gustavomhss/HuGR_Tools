import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { BatchProvider } from "../../adapter/client.js";
import type { JobQueueHealthParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeJobQueuesCommand } from "@aws-sdk/client-batch";
import type { JobQueueFinding } from "./types.js";

export const jobQueueHealthHandler = async (
  params: JobQueueHealthParams,
  ctx: ToolContext<BatchProvider>,
): Promise<ToolResult> => {
  const response = await ctx.provider.batch.send(new DescribeJobQueuesCommand({
    jobQueues: params.job_queues,
  }));

  const queues = response.jobQueues ?? [];
  if (queues.length === 0) {
    throw noDataError("job queues", "this account/region");
  }

  const findings: JobQueueFinding[] = [];
  const stateCounts: Record<string, number> = {};

  for (const q of queues) {
    const name = q.jobQueueName ?? "";
    const status = q.status ?? "unknown";
    stateCounts[status] = (stateCounts[status] ?? 0) + 1;

    if (status === "INVALID") {
      findings.push({ severity: "CRITICAL", queueName: name, finding: `Queue is INVALID — ${q.statusReason ?? "unknown reason"}` });
    }
    if (q.state === "DISABLED") {
      findings.push({ severity: "MEDIUM", queueName: name, finding: "Queue is DISABLED — jobs will not be scheduled" });
    }
    const ceCount = q.computeEnvironmentOrder?.length ?? 0;
    if (ceCount === 0) {
      findings.push({ severity: "HIGH", queueName: name, finding: "No compute environments attached" });
    }
  }

  const sections: string[] = [];
  sections.push(`## Batch Job Queues (${queues.length})`);
  sections.push("");
  sections.push("Status:");
  for (const [s, count] of Object.entries(stateCounts)) { sections.push(`  ${s}: ${count}`); }
  sections.push("");

  const headers = ["Name", "Status", "State", "Priority", "ComputeEnvs", "SchedulingPolicy"];
  const rows = queues.map(q => ({
    Name: sanitizeForOutput(q.jobQueueName ?? ""),
    Status: sanitizeForOutput(q.status ?? ""),
    State: sanitizeForOutput(q.state ?? ""),
    Priority: `${q.priority ?? 0}`,
    ComputeEnvs: `${q.computeEnvironmentOrder?.length ?? 0}`,
    SchedulingPolicy: sanitizeForOutput(q.schedulingPolicyArn ?? "-"),
  }));
  sections.push(formatCSV(headers, rows));

  if (findings.length > 0) {
    sections.push("");
    sections.push(`## Findings (${findings.length})`);
    for (const f of findings) { sections.push(`  [${f.severity}] ${sanitizeForOutput(f.queueName)}: ${f.finding}`); }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, queues.length, queues.length, 0);

  const hints: string[] = [
    "Use tl_compute_environment_status to inspect the compute environments behind these queues",
    "Use tl_failed_job_triage to diagnose failed jobs in a specific queue",
    ...(findings.length > 0 ? [`${findings.length} finding(s) detected in job queues`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
