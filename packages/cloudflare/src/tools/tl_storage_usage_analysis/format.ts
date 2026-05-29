import type {
  WeeklyBucket,
  CleanupCandidate,
  CategoryTotals,
  SortedInventoryRow,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";

export interface FinalReport {
  storageSummaryGB: number;
  videoCount: number;
  accountName: string;
  accountId: string;
  weeklyTrend: WeeklyBucket[];
  topVideos: SortedInventoryRow[];
  cleanupCandidates: CleanupCandidate[];
  categoryTotals: CategoryTotals;
  reclaimableGB: string;
  totalRawVideos: number;
  isAccountInfoAvailable: boolean;
}

// ─── Output helpers ───────────────────────────────────────────────

function buildStorageSummarySection(report: FinalReport): string {
  const lines = [
    `## Storage Summary`,
    `Account: ${report.accountName} (${report.accountId})`,
    `Total Storage: ${report.storageSummaryGB} GB`,
    `Video Count: ${report.videoCount}`,
    `Reclaimable: ${report.reclaimableGB} GB (${report.categoryTotals.grandTotal.count} candidates)`,
  ];
  return lines.join("\n");
}

function buildWeeklyTrendSection(buckets: WeeklyBucket[]): string {
  if (buckets.length === 0) return "## Weekly Upload Trend\nNo upload history found.";
  const headers = ["Week (Mon)", "Videos Uploaded", "Storage Added (MB)", "Cumulative Storage (GB)"];
  const rows: Record<string, string>[] = buckets.map((b) => ({
    "Week (Mon)": b.week,
    "Videos Uploaded": String(b.videoCount),
    "Storage Added (MB)": b.totalSizeMB,
    "Cumulative Storage (GB)": b.cumulativeSizeGB,
  }));
  return `## Weekly Upload Trend\n${formatCSV(headers, rows)}`;
}

function buildTopVideosSection(rows: SortedInventoryRow[]): string {
  if (rows.length === 0) return "## Top Videos by Size\nNo videos found.";
  const headers = ["Video Name", "UID", "Size (MB)", "Duration", "Status", "Created"];
  const csvRows: Record<string, string>[] = rows.map((r) => ({
    "Video Name": r.name,
    "UID": r.uid,
    "Size (MB)": r.sizeMB,
    "Duration": r.durationFormatted,
    "Status": r.state,
    "Created": r.created,
  }));
  return `## Top Videos by Size\n${formatCSV(headers, csvRows)}`;
}

function buildCleanupCandidatesSection(candidates: CleanupCandidate[]): string {
  if (candidates.length === 0) return "## Cleanup Candidates\nNo cleanup candidates identified.";
  const headers = ["Video Name", "UID", "Size (MB)", "Reason", "Created"];
  const rows: Record<string, string>[] = candidates.map((c) => ({
    "Video Name": c.name,
    "UID": c.uid,
    "Size (MB)": c.sizeMB,
    "Reason": c.reason,
    "Created": c.created,
  }));
  return `## Cleanup Candidates\n${formatCSV(headers, rows)}`;
}

function buildCategorySummarySection(totals: CategoryTotals): string {
  const headers = ["Category", "Count", "Total Size (MB)"];
  const rows: Record<string, string>[] = [
    { "Category": "Orphaned", "Count": String(totals.orphaned.count), "Total Size (MB)": totals.orphaned.totalSizeMB },
    { "Category": "Test/Demo", "Count": String(totals.test.count), "Total Size (MB)": totals.test.totalSizeMB },
    { "Category": "Duplicate", "Count": String(totals.duplicate.count), "Total Size (MB)": totals.duplicate.totalSizeMB },
    { "Category": "TOTAL", "Count": String(totals.grandTotal.count), "Total Size (MB)": totals.grandTotal.totalSizeMB },
  ];
  return `## Cleanup Summary by Category\n${formatCSV(headers, rows)}`;
}

export function buildOutputContent(report: FinalReport): string {
  const contextLine =
    `Storage audit for account ${report.accountName} (${report.accountId}): ` +
    `${report.videoCount} videos, ${report.storageSummaryGB} GB total, ` +
    `${report.reclaimableGB} GB reclaimable across ${report.categoryTotals.grandTotal.count} cleanup candidates`;

  return [
    contextLine,
    "",
    buildStorageSummarySection(report),
    "",
    buildWeeklyTrendSection(report.weeklyTrend),
    "",
    buildTopVideosSection(report.topVideos),
    "",
    buildCleanupCandidatesSection(report.cleanupCandidates),
    "",
    buildCategorySummarySection(report.categoryTotals),
  ].join("\n");
}

export function buildHints(
  report: FinalReport,
  degraded: string[],
  hasPagination: boolean,
): string[] {
  const hints: string[] = [
    "Stream video states: 'ready' = fully processed and streamable, 'inprogress' = still encoding, 'error' = failed upload or encoding",
    "Storage usage from /accounts/{account_id}/stream/storage-usage reflects current account totals; per-video sizes are sourced from the video inventory listing",
    "Stream video size field is in bytes; this tool displays sizes in MB (bytes / 1,048,576) and GB (bytes / 1,073,741,824)",
    "Duplicate detection is heuristic: videos with identical duration (+/-1 second) and file size within 5% are flagged as probable duplicates — confirm manually before deleting",
    "The video inventory endpoint may paginate if total_count exceeds 1,000; if pagination is detected, only the first page is included and a warning is shown",
  ];

  const reclaimRatio =
    report.storageSummaryGB > 0
      ? parseFloat(report.reclaimableGB) / report.storageSummaryGB
      : 0;
  if (report.storageSummaryGB > 0 && reclaimRatio > 0.2) {
    hints.push(
      `Cleanup candidates represent more than 20% of total storage (${report.reclaimableGB} GB of ${report.storageSummaryGB} GB) — significant reclaim opportunity`,
    );
  }
  if (report.categoryTotals.orphaned.count > 0) {
    hints.push(
      `${report.categoryTotals.orphaned.count} orphaned videos (error state or stuck inprogress > 7 days) consuming ${report.categoryTotals.orphaned.totalSizeMB} MB — safe to delete`,
    );
  }
  if (report.categoryTotals.duplicate.count > 0) {
    hints.push(
      `${report.categoryTotals.duplicate.count} probable duplicate videos flagged, consuming ${report.categoryTotals.duplicate.totalSizeMB} MB — manual review recommended before deletion`,
    );
  }
  if (
    report.weeklyTrend.length > 1 &&
    report.weeklyTrend[report.weeklyTrend.length - 1]!.totalSizeBytes >
      report.weeklyTrend[0]!.totalSizeBytes * 2
  ) {
    hints.push(
      "Upload volume in the most recent week is more than 2x the earliest tracked week, consistent with a recent upload campaign or integration surge",
    );
  }
  if (!report.isAccountInfoAvailable) {
    hints.push(
      "Account details could not be retrieved — plan limit context is unavailable; storage trend analysis is still complete",
    );
  }
  if (hasPagination) {
    hints.push(
      "Video inventory is paginated: only the first page of results is shown; total_count exceeds the returned video count",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}
