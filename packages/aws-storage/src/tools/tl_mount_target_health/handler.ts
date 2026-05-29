import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { MountTargetHealthParams } from "./schema.js";
import type { EFSProvider } from "../../adapter/client.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DescribeMountTargetsCommand,
  DescribeMountTargetSecurityGroupsCommand,
} from "@aws-sdk/client-efs";
import type { MountTargetFinding } from "./types.js";

export const mountTargetHealthHandler = async (
  params: MountTargetHealthParams,
  ctx: ToolContext<EFSProvider>,
): Promise<ToolResult> => {
  const p = params as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "file_system_id");

  const response = await ctx.provider.efs.send(new DescribeMountTargetsCommand({
    FileSystemId: params.file_system_id,
  }));

  const mountTargets = response.MountTargets ?? [];
  if (mountTargets.length === 0) {
    throw noDataError("mount targets", `file system ${params.file_system_id}`);
  }

  // Fetch security groups for each mount target in parallel
  const sgResults = await Promise.allSettled(
    mountTargets.map(mt =>
      ctx.provider.efs.send(new DescribeMountTargetSecurityGroupsCommand({
        MountTargetId: mt.MountTargetId!,
      })),
    ),
  );

  const findings: MountTargetFinding[] = [];
  const azCounts: Record<string, number> = {};

  for (let i = 0; i < mountTargets.length; i++) {
    const mt = mountTargets[i]!;
    const az = mt.AvailabilityZoneName ?? "unknown";
    azCounts[az] = (azCounts[az] ?? 0) + 1;

    if (mt.LifeCycleState !== "available") {
      findings.push({
        severity: "HIGH",
        mountTargetId: mt.MountTargetId ?? "",
        finding: `Mount target in ${mt.LifeCycleState} state`,
      });
    }

    const sgResult = sgResults[i];
    if (sgResult?.status === "fulfilled") {
      const sgs = sgResult.value.SecurityGroups ?? [];
      if (sgs.length === 0) {
        findings.push({
          severity: "MEDIUM",
          mountTargetId: mt.MountTargetId ?? "",
          finding: "No security groups attached",
        });
      }
    }
  }

  const sections: string[] = [];
  sections.push(`## Mount Targets for ${sanitizeForOutput(params.file_system_id)} (${mountTargets.length})`);
  sections.push("");

  sections.push("AZ Distribution:");
  for (const [az, count] of Object.entries(azCounts)) {
    sections.push(`  ${az}: ${count}`);
  }
  sections.push("");

  const headers = ["MountTargetID", "AZ", "SubnetID", "State", "IP", "SecurityGroups"];
  const rows = mountTargets.map((mt, i) => {
    const sgResult = sgResults[i];
    const sgs = sgResult?.status === "fulfilled" ? (sgResult.value.SecurityGroups ?? []) : [];
    return {
      MountTargetID: sanitizeForOutput(mt.MountTargetId ?? ""),
      AZ: sanitizeForOutput(mt.AvailabilityZoneName ?? ""),
      SubnetID: sanitizeForOutput(mt.SubnetId ?? ""),
      State: sanitizeForOutput(mt.LifeCycleState ?? ""),
      IP: sanitizeForOutput(mt.IpAddress ?? ""),
      SecurityGroups: sgs.join(";") || "-",
    };
  });
  sections.push(formatCSV(headers, rows));

  if (findings.length > 0) {
    sections.push("");
    sections.push(`## Findings (${findings.length})`);
    for (const f of findings) {
      sections.push(`  [${f.severity}] ${sanitizeForOutput(f.mountTargetId)}: ${f.finding}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, mountTargets.length, mountTargets.length, 0);

  const hints: string[] = [
    "Use tl_filesystem_inventory for an overview of all file systems",
    "Each AZ should have one mount target for high availability",
    ...(findings.length > 0 ? [`${findings.length} finding(s) detected — review mount target health`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
