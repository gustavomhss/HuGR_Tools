import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { AccessPointAuditParams } from "./schema.js";
import type { EFSProvider } from "../../adapter/client.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeAccessPointsCommand } from "@aws-sdk/client-efs";
import type { AccessPointFinding } from "./types.js";

export const accessPointAuditHandler = async (
  params: AccessPointAuditParams,
  ctx: ToolContext<EFSProvider>,
): Promise<ToolResult> => {

  const response = await ctx.provider.efs.send(new DescribeAccessPointsCommand({
    FileSystemId: params.file_system_id,
  }));

  const accessPoints = response.AccessPoints ?? [];
  if (accessPoints.length === 0) {
    throw noDataError("access points", params.file_system_id ? `file system ${params.file_system_id}` : "this account/region");
  }

  const findings: AccessPointFinding[] = [];
  const fsCounts: Record<string, number> = {};

  for (const ap of accessPoints) {
    const apId = ap.AccessPointId ?? "";
    const fsId = ap.FileSystemId ?? "";
    fsCounts[fsId] = (fsCounts[fsId] ?? 0) + 1;

    // Root path access — security concern
    if (!ap.RootDirectory?.Path || ap.RootDirectory.Path === "/") {
      findings.push({
        severity: "MEDIUM",
        accessPointId: apId,
        finding: "Access point uses root path (/) — consider scoping to a subdirectory",
      });
    }

    // No POSIX user enforcement
    if (!ap.PosixUser?.Uid) {
      findings.push({
        severity: "LOW",
        accessPointId: apId,
        finding: "No POSIX user identity enforced — all callers share the same UID/GID",
      });
    }

    if (ap.LifeCycleState !== "available") {
      findings.push({
        severity: "HIGH",
        accessPointId: apId,
        finding: `Access point in ${ap.LifeCycleState} state`,
      });
    }
  }

  const sections: string[] = [];
  sections.push(`## EFS Access Points (${accessPoints.length})`);
  sections.push("");

  sections.push("Per File System:");
  for (const [fsId, count] of Object.entries(fsCounts)) {
    sections.push(`  ${fsId}: ${count} access point(s)`);
  }
  sections.push("");

  const headers = ["AccessPointID", "FileSystem", "State", "RootPath", "UID", "GID", "Permissions"];
  const rows = accessPoints.map(ap => ({
    AccessPointID: sanitizeForOutput(ap.AccessPointId ?? ""),
    FileSystem: sanitizeForOutput(ap.FileSystemId ?? ""),
    State: sanitizeForOutput(ap.LifeCycleState ?? ""),
    RootPath: sanitizeForOutput(ap.RootDirectory?.Path ?? "/"),
    UID: ap.PosixUser?.Uid ? `${ap.PosixUser.Uid}` : "-",
    GID: ap.PosixUser?.Gid ? `${ap.PosixUser.Gid}` : "-",
    Permissions: sanitizeForOutput(ap.RootDirectory?.CreationInfo?.Permissions ?? "-"),
  }));
  sections.push(formatCSV(headers, rows));

  if (findings.length > 0) {
    sections.push("");
    sections.push(`## Findings (${findings.length})`);
    for (const f of findings) {
      sections.push(`  [${f.severity}] ${sanitizeForOutput(f.accessPointId)}: ${f.finding}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, accessPoints.length, accessPoints.length, 0);

  const hints: string[] = [
    "Access points provide application-specific entry points with enforced user identity",
    "Use POSIX user enforcement (UID/GID) for multi-tenant isolation",
    "Use tl_filesystem_inventory for file system overview",
    ...(findings.length > 0 ? [`${findings.length} access point finding(s) detected`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
