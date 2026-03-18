import type { StorageUsageAnalysisParams } from "./schema.js";

export type { StorageUsageAnalysisParams };

export interface RawVideo {
  uid: string;
  name: string;
  created: string;
  modified: string;
  sizeBytes: number;
  durationSeconds: number;
  state: string;
  readyToStream: boolean;
  creator: string | null;
}

export interface WeeklyBucket {
  week: string;
  videoCount: number;
  totalSizeBytes: number;
  cumulativeSizeBytes: number;
  totalSizeMB: string;
  cumulativeSizeGB: string;
}

export interface CleanupCandidate {
  uid: string;
  name: string;
  sizeBytes: number;
  sizeMB: string;
  state: string;
  reason: string;
  created: string;
}

export interface CategoryBucket {
  count: number;
  totalSizeBytes: number;
  totalSizeMB: string;
}

export interface CategoryTotals {
  orphaned: CategoryBucket;
  test: CategoryBucket;
  duplicate: CategoryBucket;
  grandTotal: CategoryBucket & { reclaimableGB: string };
}

export interface SortedInventoryRow {
  uid: string;
  name: string;
  sizeMB: string;
  durationFormatted: string;
  state: string;
  created: string;
}

export interface AccountInfo {
  id: string;
  name: string;
  type: string;
  maxUploadSizeBytes: number | null;
}
