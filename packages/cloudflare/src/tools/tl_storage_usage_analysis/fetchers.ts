import type { ToolContext } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type { StorageUsageAnalysisParams } from "./types.js";

// ─── Internal API response types ─────────────────────────────────

export interface StorageUsageApiResponse {
  result: {
    creator: string | null;
    total_storage_gigabytes: number;
    video_count: number;
    videos: Array<{ uid: string; creator: string | null; total_storage_gigabytes: number }>;
  } | null;
}

export interface VideoItem {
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

export interface VideoListApiResponse {
  result: VideoItem[];
  result_info: { count: number; total_count: number; page: number; per_page: number };
}

export interface AccountApiResponse {
  result: {
    id: string;
    name: string;
    type: string;
    created_on: string;
    settings?: { enforce_twofactor?: boolean; use_account_custom_ns_by_default?: boolean; max_upload_size?: number };
  } | null;
}

// ─── Fetch helpers ────────────────────────────────────────────────

export async function fetchStorageUsage(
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

export async function fetchVideoList(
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

export async function fetchAccountInfo(
  ctx: ToolContext<CloudflareClient>,
  params: StorageUsageAnalysisParams,
): Promise<AccountApiResponse> {
  return (await ctx.provider.get<unknown>(
    `/accounts/${params.account_id}`,
  )) as unknown as AccountApiResponse;
}
