import { z } from "zod";

export const DbSnapshotInventoryInput = z.object({
  db_instance_id: z.string().max(1024).optional().describe("Filter by DB instance identifier"),
  snapshot_type: z.enum(["automated", "manual", "shared", "public"]).optional().describe("Snapshot type filter"),
  limit: z.number().optional().default(20).describe("Max snapshots to return (default: 20)"),
  cursor: z.string().max(1024).optional().describe("Continuation token for DB instance snapshots from a prior truncated call (cluster snapshots are fetched independently and do not support cursor continuation)"),
});

export type DbSnapshotInventoryParams = z.infer<typeof DbSnapshotInventoryInput>;
