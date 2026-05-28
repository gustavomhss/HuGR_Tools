import { z } from "zod";

export const SnapshotLifecycleAuditInput = z.object({
  volume_id: z.string().optional().describe("Filter snapshots by source volume ID"),
  limit: z.number().optional().default(50).describe("Max snapshots to return (default: 50)"),
});

export type SnapshotLifecycleAuditParams = z.infer<typeof SnapshotLifecycleAuditInput>;
