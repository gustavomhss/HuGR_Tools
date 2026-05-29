import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  StorageUsageAnalysisParams,
  RawVideo,
  WeeklyBucket,
  CleanupCandidate,
  CategoryTotals,
  SortedInventoryRow,
  AccountInfo,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";

// ─── Internal API response types ─────────────────────────────────

interface StorageUsageApiResponse {
  result: {
    creator: string | null;
    total_storage_gigabytes: number;
    video_count: number;
    videos: Array<{ uid: string; creator: string | null; total_storage_gigabytes: number }>;
  } | null;
}

interface VideoItem {
  uid: string;
  readyToStream: boolean;
  status?: { state: string; errorReasonCode?: string; errorReasonText?: string };
  meta?: { name?: string };
  created: string;
  modified: string;
  size?: number;
  duration?: number;
  creator?: string | null;
}

interface VideoListApiResponse {
  result: VideoItem[];
  result_info: { count: number; total_count: number; page: number; per_page: number };
}

interface AccountApiResponse {
  result: {
    id: string;
    name: string;
    type: string;
    created_on: string;
    settings?: { enforce_twofactor?: boolean; use_account_custom_ns_by_default?: boolean; max_upload_size?: number };
  } | null;
}

interface FinalReport {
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

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchStorageUsage(
  ctx: ToolContext<CloudflareClient>,
  params: StorageUsageAnalysisParams,
): Promise<StorageUsageApiResponse> {
  const queryParams: Record<string, string> = {};
  if (params.creator) queryParams.creator = params.creator;
  return (await ctx.provider.get<unknown>(
    `/accounts/${params.account_id}/stream/storage-usage`,
    queryParams,
  )) as unknown as StorageUsageApiResponse;
}

async function fetchVideoList(
  ctx: ToolContext<CloudflareClient>,
  params: StorageUsageAnalysisParams,
): Promise<VideoListApiResponse> {
  const queryParams: Record<string, string> = {
    include_counts: "true",
    asc: "false",
  };
  if (params.creator) queryParams.creator = params.creator;
  if (params.start_date) queryParams.after = params.start_date;
  if (params.end_date) queryParams.before = params.end_date;
  return (await ctx.provider.get<unknown>(
    `/accounts/${params.account_id}/stream`,
    queryParams,
  )) as unknown as VideoListApiResponse;
}

async function fetchAccountInfo(
  ctx: ToolContext<CloudflareClient>,
  params: StorageUsageAnalysisParams,
): Promise<AccountApiResponse> {
  return (await ctx.provider.get<unknown>(
    `/accounts/${params.account_id}`,
  )) as unknown as AccountApiResponse;
}

// ─── Extract helpers ──────────────────────────────────────────────

function extractRawVideos(
  response: VideoListApiResponse,
): { videos: RawVideo[]; hasPagination: boolean } {
  const items = response.result ?? [];
  const resultInfo = response.result_info;
  const hasPagination =
    resultInfo != null && resultInfo.total_count > items.length;

  const videos: RawVideo[] = items
    .filter((v) => v.uid != null)
    .map((v) => ({
      uid: v.uid,
      name: v.meta?.name ?? "",
      created: v.created,
      modified: v.modified,
      sizeBytes: v.size ?? 0,
      durationSeconds: v.duration ?? 0,
      state: v.status?.state ?? "unknown",
      readyToStream: v.readyToStream ?? false,
      creator: v.creator ?? null,
    }));

  return { videos, hasPagination };
}

function extractAccountInfo(
  response: AccountApiResponse | null,
  accountId: string,
): AccountInfo {
  const result = response?.result ?? null;
  return {
    id: result?.id ?? accountId,
    name: result?.name ?? "Unknown Account",
    type: result?.type ?? "unknown",
    maxUploadSizeBytes: result?.settings?.max_upload_size ?? null,
  };
}

// ─── Transform helpers ────────────────────────────────────────────

function computeWeeklyBuckets(videos: RawVideo[]): WeeklyBucket[] {
  const weekMap = new Map<string, { videoCount: number; totalSizeBytes: number }>();

  for (const v of videos) {
    const d = new Date(v.created);
    const day = d.getUTCDay();
    const monday = new Date(d);
    monday.setUTCDate(d.getUTCDate() - ((day + 6) % 7));
    const weekKey = monday.toISOString().slice(0, 10);

    const existing = weekMap.get(weekKey) ?? { videoCount: 0, totalSizeBytes: 0 };
    weekMap.set(weekKey, {
      videoCount: existing.videoCount + 1,
      totalSizeBytes: existing.totalSizeBytes + v.sizeBytes,
    });
  }

  const sorted = Array.from(weekMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  let cumulativeSizeBytes = 0;

  return sorted.map(([week, data]) => {
    cumulativeSizeBytes += data.totalSizeBytes;
    return {
      week,
      videoCount: data.videoCount,
      totalSizeBytes: data.totalSizeBytes,
      cumulativeSizeBytes,
      totalSizeMB: (data.totalSizeBytes / 1048576).toFixed(2),
      cumulativeSizeGB: (cumulativeSizeBytes / 1073741824).toFixed(3),
    };
  });
}

function toCandidate(v: RawVideo, reason: string): CleanupCandidate {
  return {
    uid: v.uid,
    name: v.name,
    sizeBytes: v.sizeBytes,
    sizeMB: (v.sizeBytes / 1048576).toFixed(2),
    state: v.state,
    reason,
    created: v.created,
  };
}

function findDuplicates(videos: RawVideo[]): CleanupCandidate[] {
  const result: CleanupCandidate[] = [];
  const durationGroups = new Map<number, RawVideo[]>();

  for (const v of videos) {
    const key = Math.round(v.durationSeconds);
    if (!durationGroups.has(key)) durationGroups.set(key, []);
    durationGroups.get(key)!.push(v);
  }

  const processed = new Set<string>();
  for (const [, group] of durationGroups) {
    if (group.length < 2) continue;
    for (let i = 0; i < group.length; i++) {
      const gi = group[i]!;
      if (processed.has(gi.uid)) continue;
      const subGroup: RawVideo[] = [gi];
      for (let j = i + 1; j < group.length; j++) {
        const gj = group[j]!;
        const maxSize = Math.max(gi.sizeBytes, gj.sizeBytes, 1);
        if (Math.abs(gi.sizeBytes - gj.sizeBytes) / maxSize < 0.05) {
          subGroup.push(gj);
        }
      }
      if (subGroup.length >= 2) {
        subGroup.sort(
          (a, b) => new Date(b.created).getTime() - new Date(a.created).getTime(),
        );
        for (let k = 1; k < subGroup.length; k++) {
          const sk = subGroup[k]!;
          processed.add(sk.uid);
          result.push(
            toCandidate(
              sk,
              "Probable duplicate (same duration +-1s, size within 5%)",
            ),
          );
        }
      }
    }
  }
  return result;
}

function deriveCleanupCandidates(videos: RawVideo[]): CleanupCandidate[] {
  const orphanedUids = new Set<string>();
  const testUids = new Set<string>();
  const result: CleanupCandidate[] = [];
  const sevenDaysAgo = Date.now() - 7 * 24 * 3600 * 1000;

  for (const v of videos) {
    const isStuck = v.state === "inprogress" && Date.parse(v.created) < sevenDaysAgo;
    if (v.state === "error" || isStuck) {
      const reason = v.state === "error" ? "Upload error" : "Stuck inprogress > 7 days";
      orphanedUids.add(v.uid);
      result.push(toCandidate(v, reason));
    }
  }

  const testRegex = /\b(test|demo|dev|temp|tmp|draft|sample|dummy)\b/i;
  for (const v of videos) {
    if (!orphanedUids.has(v.uid) && testRegex.test(v.name)) {
      testUids.add(v.uid);
      result.push(toCandidate(v, "Test/demo video by name pattern"));
    }
  }

  const remaining = videos.filter((v) => !orphanedUids.has(v.uid) && !testUids.has(v.uid));
  result.push(...findDuplicates(remaining));

  const seen = new Set<string>();
  return result.filter((c) => {
    if (seen.has(c.uid)) return false;
    seen.add(c.uid);
    return true;
  });
}

function computeSortedInventory(videos: RawVideo[]): SortedInventoryRow[] {
  return [...videos]
    .sort((a, b) => b.sizeBytes - a.sizeBytes)
    .slice(0, 100)
    .map((v) => {
      const mins = Math.floor(v.durationSeconds / 60);
      const secs = String(Math.round(v.durationSeconds % 60)).padStart(2, "0");
      return {
        uid: v.uid,
        name: v.name,
        sizeMB: (v.sizeBytes / 1048576).toFixed(2),
        durationFormatted: `${mins}:${secs}`,
        state: v.state,
        created: v.created,
      };
    });
}

function computeCategoryTotals(candidates: CleanupCandidate[]): CategoryTotals {
  let orphanedCount = 0, orphanedBytes = 0;
  let testCount = 0, testBytes = 0;
  let dupCount = 0, dupBytes = 0;

  for (const c of candidates) {
    if (c.reason.includes("Stuck") || c.reason.includes("Upload error")) {
      orphanedCount++;
      orphanedBytes += c.sizeBytes;
    } else if (c.reason.includes("Test/demo")) {
      testCount++;
      testBytes += c.sizeBytes;
    } else if (c.reason.includes("Probable duplicate")) {
      dupCount++;
      dupBytes += c.sizeBytes;
    }
  }

  const grandTotalBytes = candidates.reduce((sum, c) => sum + c.sizeBytes, 0);
  return {
    orphaned: { count: orphanedCount, totalSizeBytes: orphanedBytes, totalSizeMB: (orphanedBytes / 1048576).toFixed(2) },
    test: { count: testCount, totalSizeBytes: testBytes, totalSizeMB: (testBytes / 1048576).toFixed(2) },
    duplicate: { count: dupCount, totalSizeBytes: dupBytes, totalSizeMB: (dupBytes / 1048576).toFixed(2) },
    grandTotal: {
      count: candidates.length,
      totalSizeBytes: grandTotalBytes,
      totalSizeMB: (grandTotalBytes / 1048576).toFixed(2),
      reclaimableGB: (grandTotalBytes / 1073741824).toFixed(3),
    },
  };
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

function buildOutputContent(report: FinalReport): string {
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

function buildHints(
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

// ─── Handler ──────────────────────────────────────────────────────

export const storageUsageAnalysisHandler = async (
  params: StorageUsageAnalysisParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch (parallel — Tier B)
  const [r1, r2, r3] = await Promise.allSettled([
    fetchStorageUsage(ctx, params),
    fetchVideoList(ctx, params),
    fetchAccountInfo(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;
  if (r2.status === "rejected") throw r2.reason as Error;

  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("Account");

  // Step 2: Transform
  const storageResp = r1.value as StorageUsageApiResponse;
  const storageResult = storageResp.result;
  const storageSummaryGB = storageResult?.total_storage_gigabytes ?? 0;
  const videoCount = storageResult?.video_count ?? 0;

  const { videos: rawVideos, hasPagination } = extractRawVideos(r2.value as VideoListApiResponse);
  const accountInfo = extractAccountInfo(
    r3.status === "fulfilled" ? (r3.value as AccountApiResponse) : null,
    params.account_id,
  );

  const weeklyTrend = computeWeeklyBuckets(rawVideos);
  const cleanupCandidates = deriveCleanupCandidates(rawVideos);
  const topVideos = computeSortedInventory(rawVideos);
  const categoryTotals = computeCategoryTotals(cleanupCandidates);

  const report: FinalReport = {
    storageSummaryGB,
    videoCount,
    accountName: accountInfo.name,
    accountId: accountInfo.id,
    weeklyTrend,
    topVideos,
    cleanupCandidates,
    categoryTotals,
    reclaimableGB: categoryTotals.grandTotal.reclaimableGB,
    totalRawVideos: rawVideos.length,
    isAccountInfoAvailable: accountInfo.name !== "Unknown Account",
  };

  // Step 3: Format output
  const budget = getTokenBudget("concise");
  const maxResults = getMaxResults("concise");
  const shown = Math.min(topVideos.length, maxResults);
  const content = buildOutputContent(report);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rawVideos.length, shown, 0);

  // Step 4: Hints
  const hints = buildHints(report, degraded, hasPagination);

  return { content: trimmed, hints, pagination };
};
