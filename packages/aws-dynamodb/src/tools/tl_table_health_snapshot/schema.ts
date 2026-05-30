import { z } from "zod";

export const TableHealthSnapshotInput = z.object({
  table_name: z.string().max(256).describe("DynamoDB table name"),
});

export type TableHealthSnapshotParams = z.infer<typeof TableHealthSnapshotInput>;
