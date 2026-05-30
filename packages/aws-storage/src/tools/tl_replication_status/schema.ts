import { z } from "zod";

export const ReplicationStatusInput = z.object({
  file_system_id: z.string().max(1024).optional().describe("EFS file system ID (e.g. fs-0123456789abcdef0) to check cross-region replication state; omit to inspect replication across all file systems"),
});

export type ReplicationStatusParams = z.infer<typeof ReplicationStatusInput>;
