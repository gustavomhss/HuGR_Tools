import { z } from "zod";

export const SnapshotLifecycleAuditInput = z.object({
  volume_id: z.string().optional().describe("Filter snapshots by source volume ID"),
  limit: z.number().optional().default(50).describe("Max snapshots to return (default: 50)"),
  cursor: z.string().optional().describe("Continuation token from a prior truncated call to page beyond 10,000 snapshots"),
});

export type SnapshotLifecycleAuditParams = z.infer<typeof SnapshotLifecycleAuditInput>;
