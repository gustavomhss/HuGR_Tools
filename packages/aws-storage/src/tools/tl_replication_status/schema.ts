import { z } from "zod";

export const ReplicationStatusInput = z.object({
  file_system_id: z.string().optional(),
});

export type ReplicationStatusParams = z.infer<typeof ReplicationStatusInput>;
