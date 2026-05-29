import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { EbsVolumeHealthParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeVolumesCommand, DescribeSnapshotsCommand, type Filter, type Volume } from "@aws-sdk/client-ec2";
import type { VolumeFinding } from "./types.js";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const ebsVolumeHealthHandler = async (
  rawParams: EbsVolumeHealthParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const filters: Filter[] = [];
  if (params.state_filter) {
    filters.push({ Name: "status", Values: [params.state_filter] });
  }

  // Paginate DescribeVolumes
  const volumes: Volume[] = [];
  let nextToken: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await ctx.provider.ec2.send(new DescribeVolumesCommand({
      VolumeIds: params.volume_ids,
      Filters: filters.length > 0 ? filters : undefined,
      MaxResults: Math.min(params.limit ?? 50, 500),
      NextToken: nextToken,
    }));
    volumes.push(...(resp.Volumes ?? []));
    nextToken = resp.NextToken;
    if (!nextToken) break;
  }
  if (nextToken) truncated = true;

  if (volumes.length === 0) {
    throw noDataError("volumes", params.state_filter ? `state=${params.state_filter}` : "this account/region");
  }

  const rSnapshots = await ctx.provider.ec2.send(new DescribeSnapshotsCommand({
    OwnerIds: ["self"],
    MaxResults: 200,
  })).catch(() => null);

  const snapshots = rSnapshots?.Snapshots ?? [];

  // Build snapshot lookup: volumeId -> latest snapshot date
  const latestSnapshotByVolume: Record<string, string> = {};
  for (const snap of snapshots) {
    const volId = snap.VolumeId ?? "";
    const date = snap.StartTime?.toISOString() ?? "";
    if (!latestSnapshotByVolume[volId] || date > latestSnapshotByVolume[volId]!) {
      latestSnapshotByVolume[volId] = date;
    }
  }

  // Analyze volumes
  const findings: VolumeFinding[] = [];
  let totalSizeGB = 0;
  let unattachedCount = 0;
  let unencryptedCount = 0;
  const typeCounts: Record<string, number> = {};

  for (const vol of volumes) {
    const volId = vol.VolumeId ?? "";
    const size = vol.Size ?? 0;
    totalSizeGB += size;
    const vType = vol.VolumeType ?? "unknown";
    typeCounts[vType] = (typeCounts[vType] ?? 0) + 1;

    // Unattached volumes (cost waste)
    if (vol.State === "available" || (vol.Attachments ?? []).length === 0) {
      unattachedCount++;
      findings.push({
        severity: "MEDIUM",
        volumeId: volId,
        finding: `Unattached volume (${size}GB ${vType}) — incurring cost with no use`,
      });
    }

    // Unencrypted
    if (!vol.Encrypted) {
      unencryptedCount++;
      findings.push({
        severity: "HIGH",
        volumeId: volId,
        finding: "Volume is not encrypted at rest",
      });
    }

    // No recent snapshot
    const lastSnap = latestSnapshotByVolume[volId];
    if (!lastSnap) {
      findings.push({
        severity: "MEDIUM",
        volumeId: volId,
        finding: "No snapshots found — no backup",
      });
    } else {
      const daysSinceSnap = Math.floor((Date.now() - new Date(lastSnap).getTime()) / (1000 * 60 * 60 * 24));
      if (daysSinceSnap > 30) {
        findings.push({
          severity: "LOW",
          volumeId: volId,
          finding: `Last snapshot ${daysSinceSnap} days ago`,
        });
      }
    }

    // gp2 -> gp3 migration opportunity
    if (vType === "gp2") {
      findings.push({
        severity: "LOW",
        volumeId: volId,
        finding: `gp2 volume — consider migrating to gp3 for 20% cost savings`,
      });
    }
  }

  findings.sort((a, b) => {
    const order: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    return (order[a.severity] ?? 4) - (order[b.severity] ?? 4);
  });

  const sections: string[] = [];
  sections.push("## EBS Volume Health Report");
  sections.push(`Volumes: ${volumes.length} | Total: ${totalSizeGB}GB`);
  sections.push(`Unattached: ${unattachedCount} | Unencrypted: ${unencryptedCount}`);
  sections.push(`Snapshots found: ${snapshots.length}`);
  sections.push("");

  // Type distribution
  sections.push("Type Distribution:");
  for (const [vtype, count] of Object.entries(typeCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${vtype}: ${count}`);
  }
  sections.push("");

  // Volumes table
  const maxResults = getMaxResults("concise");
  const shown = volumes.slice(0, maxResults);
  const headers = ["VolumeID", "Size", "Type", "State", "Encrypted", "AZ", "Attached"];
  const rows = shown.map(vol => ({
    VolumeID: sanitizeForOutput(vol.VolumeId ?? ""),
    Size: `${vol.Size ?? 0}GB`,
    Type: sanitizeForOutput(vol.VolumeType ?? ""),
    State: sanitizeForOutput(vol.State ?? ""),
    Encrypted: vol.Encrypted ? "yes" : "NO",
    AZ: sanitizeForOutput(vol.AvailabilityZone ?? ""),
    Attached: (vol.Attachments ?? []).length > 0 ? sanitizeForOutput(vol.Attachments![0]!.InstanceId ?? "") : "-",
  }));
  sections.push(formatCSV(headers, rows));

  if (findings.length > 0) {
    sections.push("");
    sections.push(`## Findings (${findings.length})`);
    const fHeaders = ["Severity", "VolumeID", "Finding"];
    const fRows = findings.slice(0, 20).map(f => ({
      Severity: f.severity,
      VolumeID: sanitizeForOutput(f.volumeId),
      Finding: f.finding.slice(0, 80),
    }));
    sections.push(formatCSV(fHeaders, fRows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, volumes.length, shown.length, 0);

  const baseHints: string[] = [
    "Use tl_snapshot_lifecycle_audit for detailed snapshot management",
    "Use tl_instance_health_triage to see volumes attached to a specific instance",
    ...(unattachedCount > 0 ? [`${unattachedCount} unattached volume(s) — consider deleting to save costs`] : []),
    ...(unencryptedCount > 0 ? [`${unencryptedCount} unencrypted volume(s) — enable encryption for compliance`] : []),
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${volumes.length} items processed. Pass cursor="${nextToken}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated ? { ...pagination, hasMore: true, nextCursor: nextToken } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
