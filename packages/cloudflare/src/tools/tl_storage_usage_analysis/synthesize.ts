import type {
  RawVideo,
  WeeklyBucket,
  CleanupCandidate,
  CategoryTotals,
  SortedInventoryRow,
  AccountInfo,
} from "./types.js";
import type {
  VideoListApiResponse,
  AccountApiResponse,
} from "./fetchers.js";

// ─── Extract helpers ──────────────────────────────────────────────

export function extractRawVideos(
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

export function extractAccountInfo(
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

export function computeWeeklyBuckets(videos: RawVideo[]): WeeklyBucket[] {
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

export function deriveCleanupCandidates(videos: RawVideo[]): CleanupCandidate[] {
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

export function computeSortedInventory(videos: RawVideo[]): SortedInventoryRow[] {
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

export function computeCategoryTotals(candidates: CleanupCandidate[]): CategoryTotals {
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
