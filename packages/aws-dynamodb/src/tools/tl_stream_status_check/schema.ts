import { z } from "zod";

export const StreamStatusCheckInput = z.object({
  table_name: z.string().max(256).optional().describe("Specific table to check streams. If omitted, checks all tables."),
});

export type StreamStatusCheckParams = z.infer<typeof StreamStatusCheckInput>;
