import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { BatchProvider } from "../../adapter/client.js";
import type { ComputeEnvironmentStatusParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeComputeEnvironmentsCommand } from "@aws-sdk/client-batch";
import type { ComputeEnvFinding } from "./types.js";

export const computeEnvironmentStatusHandler = async (
  params: ComputeEnvironmentStatusParams,
  ctx: ToolContext<BatchProvider>,
): Promise<ToolResult> => {
  const response = await ctx.provider.batch.send(new DescribeComputeEnvironmentsCommand({
    computeEnvironments: params.compute_environments,
  }));

  const envs = response.computeEnvironments ?? [];
  if (envs.length === 0) {
    throw noDataError("compute environments", "this account/region");
  }

  const findings: ComputeEnvFinding[] = [];
  const stateCounts: Record<string, number> = {};
  const typeCounts: Record<string, number> = {};

  for (const env of envs) {
    const name = env.computeEnvironmentName ?? "";
    const state = env.status ?? "unknown";
    stateCounts[state] = (stateCounts[state] ?? 0) + 1;
    const cType = env.type ?? "unknown";
    typeCounts[cType] = (typeCounts[cType] ?? 0) + 1;

    if (state === "INVALID") {
      findings.push({ severity: "CRITICAL", envName: name, finding: `Compute environment is INVALID — ${env.statusReason ?? "unknown reason"}` });
    }
    if (env.state === "DISABLED") {
      findings.push({ severity: "MEDIUM", envName: name, finding: "Compute environment is DISABLED" });
    }
    const maxVcpus = env.computeResources?.maxvCpus ?? 0;
    const minVcpus = env.computeResources?.minvCpus ?? 0;
    if (minVcpus > 0 && minVcpus === maxVcpus) {
      findings.push({ severity: "LOW", envName: name, finding: `Fixed capacity (min=max=${minVcpus} vCPUs) — no scaling flexibility` });
    }
  }

  const sections: string[] = [];
  sections.push(`## Batch Compute Environments (${envs.length})`);
  sections.push("");
  sections.push("Status:");
  for (const [s, count] of Object.entries(stateCounts)) { sections.push(`  ${s}: ${count}`); }
  sections.push("Type:");
  for (const [t, count] of Object.entries(typeCounts)) { sections.push(`  ${t}: ${count}`); }
  sections.push("");

  const headers = ["Name", "Status", "State", "Type", "MinvCPUs", "MaxvCPUs", "DesiredvCPUs"];
  const rows = envs.map(env => ({
    Name: sanitizeForOutput(env.computeEnvironmentName ?? ""),
    Status: sanitizeForOutput(env.status ?? ""),
    State: sanitizeForOutput(env.state ?? ""),
    Type: sanitizeForOutput(env.type ?? ""),
    MinvCPUs: `${env.computeResources?.minvCpus ?? "-"}`,
    MaxvCPUs: `${env.computeResources?.maxvCpus ?? "-"}`,
    DesiredvCPUs: `${env.computeResources?.desiredvCpus ?? "-"}`,
  }));
  sections.push(formatCSV(headers, rows));

  if (findings.length > 0) {
    sections.push("");
    sections.push(`## Findings (${findings.length})`);
    for (const f of findings) { sections.push(`  [${f.severity}] ${sanitizeForOutput(f.envName)}: ${f.finding}`); }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, envs.length, envs.length, 0);

  const invalid = envs.filter(e => e.status === "INVALID").length;
  const hints: string[] = [
    "Use tl_job_queue_health to see which queues use these compute environments",
    "Use tl_batch_capacity_review for detailed capacity analysis",
    ...(invalid > 0 ? [`CRITICAL: ${invalid} compute environment(s) in INVALID state`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
