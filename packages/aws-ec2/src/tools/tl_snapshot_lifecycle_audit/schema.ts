import { z } from "zod";

export const SnapshotLifecycleAuditInput = z.object({
  volume_id: z.string().max(1024).optional().describe("Filter snapshots by source volume ID"),
  limit: z.number().optional().default(50).describe("Per-page MaxResults passed to DescribeSnapshots (default: 50). Controls how many snapshots are fetched per API call, not total returned — use the cursor for pagination beyond the first page."),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 10,000 snapshots"),
});

export type SnapshotLifecycleAuditParams = z.infer<typeof SnapshotLifecycleAuditInput>;
