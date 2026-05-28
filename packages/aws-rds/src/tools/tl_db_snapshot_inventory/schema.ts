import { z } from "zod";

export const DbSnapshotInventoryInput = z.object({
  db_instance_id: z.string().optional().describe("Filter by DB instance identifier"),
  snapshot_type: z.enum(["automated", "manual", "shared", "public"]).optional().describe("Snapshot type filter"),
  limit: z.number().optional().default(20).describe("Max snapshots to return (default: 20)"),
});

export type DbSnapshotInventoryParams = z.infer<typeof DbSnapshotInventoryInput>;
