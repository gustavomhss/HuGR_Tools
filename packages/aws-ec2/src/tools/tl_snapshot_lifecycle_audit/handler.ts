import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { SnapshotLifecycleAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeSnapshotsCommand, type Filter, type Snapshot } from "@aws-sdk/client-ec2";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const snapshotLifecycleAuditHandler = async (
  rawParams: SnapshotLifecycleAuditParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const filters: Filter[] = [];
  if (params.volume_id) {
    filters.push({ Name: "volume-id", Values: [params.volume_id] });
  }

  const snapshots: Snapshot[] = [];
  let nextToken: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await ctx.provider.ec2.send(new DescribeSnapshotsCommand({
      OwnerIds: ["self"],
      Filters: filters.length > 0 ? filters : undefined,
      MaxResults: Math.min(params.limit ?? 50, 1000),
      NextToken: nextToken,
    }));
    snapshots.push(...(resp.Snapshots ?? []));
    nextToken = resp.NextToken;
    if (!nextToken) break;
  }
  if (nextToken) truncated = true;

  if (snapshots.length === 0) {
    throw noDataError("snapshots", params.volume_id ? `volume=${params.volume_id}` : "this account/region");
  }

  let totalSizeGB = 0;
  let encryptedCount = 0;
  let oldCount = 0;
  const now = Date.now();

  for (const snap of snapshots) {
    totalSizeGB += snap.VolumeSize ?? 0;
    if (snap.Encrypted) encryptedCount++;
    const age = snap.StartTime ? Math.floor((now - snap.StartTime.getTime()) / (1000 * 60 * 60 * 24)) : 999;
    if (age > 90) oldCount++;
  }

  const sections: string[] = [];
  sections.push("## Snapshot Lifecycle Audit");
  sections.push(`Snapshots: ${snapshots.length} | Total size: ${totalSizeGB}GB`);
  sections.push(`Encrypted: ${encryptedCount}/${snapshots.length} | Older than 90 days: ${oldCount}`);
  sections.push("");

  const maxResults = getMaxResults("concise");
  const sorted = [...snapshots].sort((a, b) => {
    const aTime = a.StartTime?.getTime() ?? 0;
    const bTime = b.StartTime?.getTime() ?? 0;
    return bTime - aTime; // newest first
  });
  const shown = sorted.slice(0, maxResults);

  const headers = ["SnapshotID", "VolumeID", "Size", "State", "Encrypted", "Age", "Description"];
  const rows = shown.map(snap => {
    const age = snap.StartTime ? Math.floor((now - snap.StartTime.getTime()) / (1000 * 60 * 60 * 24)) : 0;
    return {
      SnapshotID: sanitizeForOutput(snap.SnapshotId ?? ""),
      VolumeID: sanitizeForOutput(snap.VolumeId ?? "-"),
      Size: `${snap.VolumeSize ?? 0}GB`,
      State: sanitizeForOutput(snap.State ?? ""),
      Encrypted: snap.Encrypted ? "yes" : "NO",
      Age: `${age}d`,
      Description: sanitizeForOutput((snap.Description ?? "").slice(0, 40)),
    };
  });
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, snapshots.length, shown.length, 0);

  const baseHints: string[] = [
    "Use tl_ebs_volume_health for volume-level analysis",
    "Consider AWS Data Lifecycle Manager (DLM) for automated snapshot policies",
    ...(oldCount > 0 ? [`${oldCount} snapshot(s) older than 90 days — review retention policy`] : []),
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${snapshots.length} snapshots processed. Pass cursor="${nextToken}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated && nextToken
    ? { ...pagination, hasMore: true, nextCursor: nextToken }
    : pagination;

  return { content: trimmed, hints, pagination: finalPagination };
};
