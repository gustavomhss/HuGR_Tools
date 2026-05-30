import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type { StorageUsageAnalysisParams } from "./types.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import {
  fetchStorageUsage,
  fetchVideoList,
  fetchAccountInfo,
  type StorageUsageApiResponse,
  type VideoListApiResponse,
  type AccountApiResponse,
} from "./fetchers.js";
import {
  extractRawVideos,
  extractAccountInfo,
  computeWeeklyBuckets,
  deriveCleanupCandidates,
  computeSortedInventory,
  computeCategoryTotals,
} from "./synthesize.js";
import {
  buildOutputContent,
  buildHints,
  type FinalReport,
} from "./format.js";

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
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shown = Math.min(topVideos.length, maxResults);
  const content = buildOutputContent(report);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rawVideos.length, shown, 0);

  // Step 4: Hints
  const hints = buildHints(report, degraded, hasPagination);

  return { content: trimmed, hints, pagination };
};
