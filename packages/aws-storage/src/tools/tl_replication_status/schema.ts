import { z } from "zod";

export const ReplicationStatusInput = z.object({
  file_system_id: z.string().max(1024).optional(),
});

export type ReplicationStatusParams = z.infer<typeof ReplicationStatusInput>;
