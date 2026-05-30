import { z } from "zod";

export const DbLogFilesInput = z.object({
  db_instance_id: z.string().max(1024).describe("DB instance identifier"),
  filename_prefix: z.string().max(1024).optional().describe("Filter by log filename prefix (e.g., error, slowquery)"),
  limit: z.number().optional().default(20).describe("Max log files to return"),
});

export type DbLogFilesParams = z.infer<typeof DbLogFilesInput>;
